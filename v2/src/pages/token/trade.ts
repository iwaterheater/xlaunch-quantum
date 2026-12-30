import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Hex } from "viem";
import { cleanSymbol } from "@/components/token";
import { toast } from "@/components/toast";
import { requestConnect } from "@/components/wallet";
import { explorerUrl } from "@/config/network";
import { useCoinUsd, useQuoteUsd } from "@/lib/api";
import { erc20Abi } from "@/lib/chain/abis";
import { chain } from "@/lib/chain/client";
import { classifyTxError, shortError, txErrorMessage } from "@/lib/chain/errors";
import { bridgeSymbols } from "@/lib/chain/routes";
import { buildTrade, canRoute, quoteTrade, readMarket, spenderOf, type Market, type Side, type TradeQuote, type Via } from "@/lib/chain/swap";
import { fromUnits } from "@/lib/chain/units";
import { ensureAllowance, erc20Balance, nativeBalance, sendTx, switchNetwork, usePayBalance, useErc20Balance, useWallet, waitTx } from "@/lib/chain/wallet";
import { useT } from "@/lib/i18n";
import { isNative, NATIVE_QUOTE, tokenQuote } from "@/lib/quote";
import { minOut, reportTradeFailure } from "./lib";
import type { TokenFull } from "./types";

// Trading one coin from its page: the live market, the quote for the typed amount, and sending the trade. Where the
// coin trades and how OKB gets there is lib/chain/swap.ts's business; this file turns it into what the panel shows and
// walks a trade through the wallet.

export type { Side, Via };
export type TradeResult = { kind: "ok"; hash: string; received?: number } | { kind: "cancelled" } | { kind: "error"; text: string; hash?: string };

const FAST = 2_000;
/** How long a price may take before the panel says that the network doesn't answer. */
const LATE = 8_000;
const isNoQuote = (e: unknown) => (e as { code?: string } | null)?.code === "no-quote";
/** Blocks (about a second each) the wallet cap lasts after a V3 launch. */
const CAP_BLOCKS = 366;
/** How much of a trade the way between OKB and the pair may lose before the panel warns, and before it asks twice. */
export const ROUTE_WARN = 0.03;
export const ROUTE_ASK = 0.15;

/** The coin's market read from the chain, every 2 s (shared by the trade panel and the graduation card). */
export const useMarket = (tk: Pick<TokenFull, "address" | "kind" | "pool" | "curve" | "quote" | "graduated">) =>
  useQuery({ queryKey: ["market", tk.address], queryFn: () => readMarket(tk), refetchInterval: FAST, placeholderData: keepPreviousData });

/** Pair tokens still to come in before the coin graduates, trading fees included; undefined once it has. */
export function toGraduate(tk: TokenFull, m: Market | undefined): number | undefined {
  if (tk.graduated || m?.venue === "v2") return undefined;
  if (m?.venue === "curve") {
    if (m.left <= 0n) return undefined;
    const net = (Number(m.quote) * Number(m.left)) / Number(m.token - m.left);
    return net / 10 ** tokenQuote(tk).decimals / (1 - Number(m.buyBps) / 10_000);
  }
  const left = (tk.raise_target_native ?? 0) - (tk.real_eth_native ?? 0);
  return left > 0 ? left / 0.99 : undefined;
}

export function useTrade(tk: TokenFull, side: Side, amount: bigint, slip: number, via: Via) {
  const t = useT();
  const qc = useQueryClient();
  const { address: wallet, wrongNetwork, wallet: app } = useWallet();
  const buy = side === "buy";
  const pair = tokenQuote(tk);
  const native = isNative(pair);
  const inOkb = native || via === "okb";
  /** OKB crosses Uniswap to reach this coin's pair. */
  const routed = inOkb && !native;
  /** What a buy pays with and a sell is paid in. */
  const pay = inOkb ? NATIVE_QUOTE : pair;

  const { data: m } = useMarket(tk);
  const venue = m?.venue ?? tk.venue;
  const graduated = venue === "v2" || tk.graduated;

  const { data: payBal } = usePayBalance(pay.address, wallet, FAST);
  const { data: coinBal } = useErc20Balance(tk.address, wallet, FAST);

  // ---- the typed amount
  const key = m && ("sqrt" in m ? m.sqrt.toString() : `${m.token}/${m.quote}`);
  const quote = useQuery({
    queryKey: ["trade-quote", tk.address, side, via, amount.toString(), key],
    queryFn: () => quoteTrade(tk, m!, side, amount, via),
    enabled: !!m && amount > 0n && (!routed || canRoute(tk.quote)),
    // the last answer stays while the next one comes, so the figures don't blink
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[2] === side && prevQuery.queryKey[3] === via ? prev : undefined),
    staleTime: 3_000,
    refetchInterval: (x) => (routed || (x.state.status === "error" && !isNoQuote(x.state.error)) ? 5_000 : false),
    retry: (n, e) => !isNoQuote(e) && n < 2,
  });
  const q: TradeQuote | undefined = amount > 0n ? quote.data : undefined;
  // asking again clears the error while it runs: the verdict on this amount stays until the next answer
  const asked = `${side}:${via}:${amount}`;
  const [noneFor, setNoneFor] = useState("");
  useEffect(() => {
    if (!quote.isFetching) setNoneFor(isNoQuote(quote.error) ? asked : "");
  }, [quote.isFetching, quote.error, asked]);
  const noMarket = amount > 0n && !q && noneFor === asked;
  const out = q?.out;

  // ---- no figures after a while: the panel says why instead of leaving a dash
  const waiting = amount > 0n && out === undefined && !noMarket;
  const [late, setLate] = useState(false);
  useEffect(() => {
    setLate(false);
    if (!waiting) return;
    const id = setTimeout(() => setLate(true), LATE);
    return () => clearTimeout(id);
  }, [waiting]);

  // ---- what the way between OKB and the pair costs, at today's prices of the two
  const okbUsd = useCoinUsd();
  const pairUsd = useQuoteUsd(tk.quote);
  const lossOf = useCallback(
    (s: Side, amt: bigint, x: TradeQuote): number | undefined => {
      if (!routed || x.pair <= 0n || !(okbUsd > 0) || !(pairUsd > 0)) return undefined;
      const okb = fromUnits(s === "buy" ? amt : x.out) * okbUsd;
      const mid = fromUnits(x.pair + x.refund, pair.decimals) * pairUsd;
      return Math.max(0, 1 - (s === "buy" ? mid / okb : okb / mid));
    },
    [routed, okbUsd, pairUsd, pair.decimals],
  );
  const routeLoss = q && lossOf(side, amount, q);

  // ---- allowance: an ERC-20 is pulled by the contract that trades it, OKB travels with the transaction
  const spend = spenderOf(tk, venue, side, via);
  const allowance = useQuery({
    queryKey: ["allowance", spend?.token, spend?.spender, wallet],
    queryFn: () => chain().readContract({ address: spend!.token as Hex, abi: erc20Abi, functionName: "allowance", args: [wallet as Hex, spend!.spender as Hex] }),
    enabled: !!spend && !!wallet,
    refetchInterval: 15_000,
  });
  const needsApprove = !!spend && !!wallet && allowance.data !== undefined && allowance.data < amount;

  // ---- the cap of the first minutes: nobody may hold more than 2% of a V3 coin
  const cap = m?.venue === "v3" ? m.cap : null;
  const overLimit = buy && cap !== null && out !== undefined && (coinBal ?? 0n) + out > cap;
  const insufficient = !!wallet && amount > ((buy ? payBal : coinBal) ?? 0n);

  const busy = useRef(false);
  const execute = useCallback(
    /** `agreed`: the wallet's owner has said yes to losing ROUTE_ASK or more on the way through Uniswap. */
    async (s: Side, amt: bigint, sl: number, onStatus: (text: string, hash?: string) => void = () => {}, agreed = false): Promise<TradeResult> => {
      if (!wallet) {
        requestConnect();
        return { kind: "cancelled" };
      }
      if (wrongNetwork) {
        await switchNetwork().catch(() => {});
        return { kind: "cancelled" };
      }
      if (amt <= 0n || busy.current) return { kind: "cancelled" };
      busy.current = true;
      const id = `trade-${Date.now()}`;
      const sym = cleanSymbol(tk.symbol);
      const title = s === "buy" ? t("Buying {s}", { s: sym }) : t("Selling {s}", { s: sym });
      let sent: Hex | undefined;
      /** The wallet has been asked for something: until then a failure is only a price that didn't come. */
      let atWallet = false;
      let tick: ReturnType<typeof setInterval> | undefined;
      const say = (text: string, hash?: string) => {
        onStatus(text, hash);
        toast({ id, title, body: text, tone: "pending", href: hash ? explorerUrl.tx(hash) : undefined, hrefLabel: t("View on explorer ↗") });
      };
      try {
        let market = await readMarket(tk);
        // no way through Uniswap at all is a way that takes everything
        let fresh = await quoteTrade(tk, market, s, amt, via).catch((e) => {
          if (routed && isNoQuote(e)) return undefined;
          throw e;
        });
        const lost = fresh ? (lossOf(s, amt, fresh) ?? 0) : 1;
        if (!fresh || (lost >= ROUTE_ASK && !agreed)) {
          const text = t("Swapping between OKB and {s} would take {p}% of this trade: the pools on the way hold too little. Nothing was traded. Choose {s} instead of OKB in the trade panel.", {
            s: pair.symbol,
            p: Math.round(lost * 100),
          });
          toast({ id, title: t("Trade failed"), body: text, tone: "error" });
          return { kind: "error", text };
        }
        const ask = spenderOf(tk, market.venue, s, via);
        // Selling a coin again and again asks once; a pair's token is approved for this buy only.
        const approved =
          !!ask &&
          (await ensureAllowance(
            { ...ask, owner: wallet, amount: amt, max: s === "sell" },
            () => {
              atWallet = true;
              say(s === "sell" ? t("First, allow the trade contract to take your {s}: confirm in your wallet…", { s: sym }) : t("First, allow this buy to take your {s}: confirm in your wallet…", { s: pair.symbol }));
            },
            (h) => say(t("Waiting for the approval…"), h),
          ));
        // An approval takes seconds, so the price is read again: the minimum is set against the price of this moment.
        if (approved) {
          market = await readMarket(tk);
          fresh = await quoteTrade(tk, market, s, amt, via);
        }
        const { tx } = buildTrade(tk, market, s, amt, via, fresh, minOut(fresh.out, sl), wallet);
        const balance = () => (inOkb ? nativeBalance(wallet) : erc20Balance(pay.address, wallet)).catch(() => undefined);
        const before = s === "sell" ? await balance() : undefined;
        say(t("Confirm in your wallet…"));
        atWallet = true;
        const hash = await sendTx(tx, { patient: approved });
        sent = hash;
        const started = Date.now();
        const waitText = (sec: number) =>
          sec < 8
            ? t("Waiting for confirmation…")
            : sec < 40
              ? t("In the queue for {n}s. The network is busy.", { n: sec })
              : t("Still waiting after {n}s. Don't send it again: this trade may still go through.", { n: sec });
        say(waitText(0), hash);
        tick = setInterval(() => say(waitText(Math.floor((Date.now() - started) / 1000)), hash), 1000);
        const receipt = await waitTx(hash);
        clearInterval(tick);
        let received: number | undefined;
        if (before !== undefined) {
          const after = await balance();
          // gas came out of the same OKB
          const gas = inOkb ? receipt.gasUsed * receipt.effectiveGasPrice : 0n;
          if (after !== undefined && after + gas > before) received = fromUnits(after + gas - before, pay.decimals);
        }
        const done = s === "buy" ? t("Bought!") : t("Sold!");
        onStatus(done, hash);
        toast({ id, title: done, body: sym, tone: "ok", href: explorerUrl.tx(hash), hrefLabel: t("View on explorer ↗") });
        qc.invalidateQueries();
        setTimeout(() => qc.invalidateQueries(), 2500);
        return { kind: "ok", hash, received };
      } catch (e) {
        clearInterval(tick);
        const kind = classifyTxError(e);
        if (kind === "cancelled") {
          toast({ id, title: t("Cancelled"), body: t("Nothing was sent."), tone: "info", ttl: 2500 });
          return { kind: "cancelled" };
        }
        // A wallet on another network never got the trade: nothing to study.
        if (kind !== "network" && kind !== "network-unknown")
          reportTradeFailure({ kind, side: s, sent: !!sent, wallet: app?.id ?? "", pool: graduated, slip: sl, text: (e as Error)?.message?.split("\n")[0]?.slice(0, 300) ?? "" });
        const text = isNoQuote(e)
          ? t("Nothing to trade at this amount.")
          : kind === "busy" && !atWallet
            ? t("The connection dropped. Nothing was sent. Check your network and try again.")
            : txErrorMessage(t, kind, shortError(e, t("Transaction failed")), sl);
        toast({ id, title: t("Trade failed"), body: text, tone: "error", href: sent ? explorerUrl.tx(sent) : undefined, hrefLabel: t("View on explorer ↗") });
        return { kind: "error", text, hash: sent };
      } finally {
        busy.current = false;
      }
    },
    [wallet, wrongNetwork, tk, t, qc, app, graduated, via, routed, inOkb, pay, pair.symbol, lossOf],
  );

  return {
    /** The coin's pair, and what this trade pays with or is paid in: the pair's token, or OKB. */
    pair,
    pay,
    routed,
    /** The tokens OKB passes on its way to the pair: ["OKB", "USD₮0", "USDG"]. */
    bridge: routed && q?.bridge ? bridgeSymbols(q.bridge) : undefined,
    /** The share of the trade lost on that way, 0..1. */
    routeLoss,
    /** No pool, or none deep enough, for this amount. */
    noMarket,
    quoting: amount > 0n && quote.isFetching,
    /** Its price is not known yet, and OKB's way through Uniswap could cost a lot: not to be sent blindly. */
    unpriced: routed && waiting,
    /** The price has been awaited for too long. */
    late: waiting && late,
    wallet,
    wrongChain: !!wallet && wrongNetwork,
    venue,
    graduated,
    ready: !!m,
    payBal,
    coinBal,
    needsApprove,
    insufficient,
    overLimit,
    /** The cap in whole coins while it lasts, and about when it ends. */
    cap: cap === null ? null : fromUnits(cap),
    capEndsAt: cap === null ? null : tk.created_at + CAP_BLOCKS,
    toGraduate: toGraduate(tk, m),
    graduates: !!q?.graduates,
    out,
    minReceived: out ? minOut(out, slip) : 0n,
    impact: q?.impact,
    refund: q?.refund ?? 0n,
    execute,
  };
}
