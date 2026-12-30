import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { encodeFunctionData, type Hex } from "viem";
import { cleanSymbol, progressOf } from "@/components/token";
import { TxLine, useTxAction } from "@/components/tx";
import { Badge, Button, Copy, CurveProgress, cx, Empty, QuoteIcon, Skeleton, StateBadge, TokenImage, Who } from "@/components/ui";
import { requestConnect } from "@/components/wallet";
import { lockedForGood, V3_FEE_BPS } from "@/config/contracts";
import { explorerUrl, NETWORK } from "@/config/network";
import { useDividends, useMoney, useProfile } from "@/lib/api";
import { distributorAbi, taxFactoryAbi, taxTokenAbi } from "@/lib/chain/abis";
import { normalizeAddress } from "@/lib/chain/address";
import { chain } from "@/lib/chain/client";
import { fromUnits } from "@/lib/chain/units";
import { useAccount, useErc20Balance } from "@/lib/chain/wallet";
import { fmtCoin, shortAddr } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { isNative, tokenQuote } from "@/lib/quote";
import type { Token } from "@/lib/types";
import { num } from "./lib";
import { toGraduate, useMarket } from "./trade";
import type { TokenFull } from "./types";
import { Ago, KV, SortToggle } from "./ui";
import { UnwrapOkb } from "./Unwrap";

// The right column under the trade panel: the way to graduation, a dividend coin's payouts and its creator's wallet,
// and the coin's facts. Also the "Dev coins" tab.

export function CurveCard({ tk }: { tk: TokenFull }) {
  const t = useT();
  const sym = cleanSymbol(tk.symbol);
  const pair = tokenQuote(tk);
  const { data: m } = useMarket(tk);
  const p = progressOf(tk);
  const left = toGraduate(tk, m);
  const curve = tk.venue === "curve";
  return (
    <div className={cx("panel space-y-3 p-4", tk.graduated ? "border-gold/30" : "border-accent/25")}>
      <div className="flex items-center justify-between">
        <span className={cx("label", tk.graduated ? "text-gold" : "text-accent")}>{tk.graduated ? t("Graduated") : curve ? t("On the curve") : t("On the way to graduation")}</span>
        {tk.graduated && tk.graduated_at ? <Ago ts={tk.graduated_at} suffix className="text-[12px] text-muted" /> : <span className="display num text-[16px]">{tk.graduated ? "100%" : `${(p * 100).toFixed(2)}%`}</span>}
      </div>
      <CurveProgress value={p} cells={28} />
      {tk.graduated ? (
        <p className="text-[13px] leading-relaxed text-muted">
          {tk.kind === "tax"
            ? t("Its curve sold out and opened a Uniswap pool with everything it raised. The pool's shares were burned, so nobody can take the liquidity out.")
            : lockedForGood(tk.locker)
              ? t("It keeps trading in the same Uniswap pool, and its liquidity stays locked for good.")
              : t("It keeps trading in the same Uniswap pool, and its liquidity stays locked.")}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-[10px] border border-line bg-panel-2 px-3 py-2">
              <div className="text-[11px] text-muted">{t("{x} to graduation", { x: pair.symbol })}</div>
              <div className="num text-[16px]">{left !== undefined ? num(left) : "—"}</div>
            </div>
            <div className="rounded-[10px] border border-line bg-panel-2 px-3 py-2">
              <div className="truncate text-[11px] text-muted">{curve ? t("{x} left on the curve", { x: sym }) : t("{x} in the pool", { x: pair.symbol })}</div>
              <div className="num text-[16px]">{curve ? num(m?.venue === "curve" ? fromUnits(m.left) : tk.real_token) : num(tk.real_eth_native ?? tk.real_eth)}</div>
            </div>
          </div>
          <p className="text-[13px] leading-relaxed text-muted">
            {curve
              ? t("When the last token on the curve is sold, a Uniswap pool opens with everything raised and its shares are burned.")
              : t(
                  lockedForGood(tk.locker)
                    ? "The whole supply went into this Uniswap pool at launch, and the liquidity is locked for good. At {n} {s} in the pool the token graduates."
                    : "The whole supply went into this Uniswap pool at launch, and the liquidity is locked. At {n} {s} in the pool the token graduates.",
                  { n: num(tk.raise_target_native ?? 0), s: pair.symbol },
                )}
          </p>
        </>
      )}
    </div>
  );
}

/** A dividend coin: what its holders have been paid, what waits for this wallet, and the tax it comes from. */
export function DividendsCard({ tk }: { tk: TokenFull }) {
  const t = useT();
  const money = useMoney();
  const { address } = useAccount();
  const { data } = useDividends(tk.address, tk.kind === "tax");
  const { busy, status, run } = useTxAction();
  const { data: bal } = useErc20Balance(tk.kind === "tax" ? tk.address : undefined, address, 15_000);
  const tax = tk.tax;
  const claimable = useQuery({
    queryKey: ["claimable", tax?.distributor, address],
    queryFn: () => chain().readContract({ address: tax!.distributor as Hex, abi: distributorAbi, functionName: "claimable", args: [address as Hex] }),
    enabled: !!tax && !!address,
    refetchInterval: 10_000,
  });
  if (!tax) return null;
  const pair = tokenQuote(tk);
  // On the OKB pair dividends arrive as wrapped OKB: the distributor pays the pair's token as it is.
  const paidIn = isNative(pair) ? "WOKB" : pair.symbol;
  const mine = claimable.data ?? 0n;
  const amount = fromUnits(mine, pair.decimals);
  const floor = data?.floor ?? 0;
  const below = bal !== undefined && floor > 0 && fromUnits(bal) < floor;
  const split = [
    [t("Dividends"), tax.dividend_bps],
    [t("Creator"), tax.creator_bps],
    [t("Burn"), tax.burn_bps],
  ] as const;

  const claim = () =>
    run({
      title: t("Claiming dividends"),
      tx: { to: tax.distributor, data: encodeFunctionData({ abi: distributorAbi, functionName: "claim" }) },
      done: t("{a} is in your wallet.", { a: fmtCoin(amount, paidIn) }),
    });

  return (
    <div className="panel frame p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="label text-accent">{t("Dividends")}</span>
        <span className="text-[11.5px] text-muted">{t("paid in {s}", { s: paidIn })}</span>
      </div>
      <div className="mt-3 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[12px] text-muted">{address ? t("Waiting for you") : t("Paid to holders so far")}</div>
          <div className="num display mt-0.5 truncate text-[22px] leading-tight">{address ? fmtCoin(amount, paidIn) : money(data?.deposited ?? tk.rewards_paid)}</div>
        </div>
        <Button size="sm" onClick={address ? claim : requestConnect} disabled={busy || (!!address && mine === 0n)}>
          {!address ? t("Connect wallet") : busy ? t("Claiming…") : mine > 0n ? t("Claim") : t("Nothing yet")}
        </Button>
      </div>
      <TxLine status={status} className="mt-2" />
      {isNative(pair) && <UnwrapOkb className="mt-3" />}
      <dl className="mt-3 space-y-2 border-t border-line pt-3 text-[12.5px]">
        {!!address && <KV k={t("Paid to holders so far")} v={`${money(data?.deposited ?? tk.rewards_paid)} · ${fmtCoin(data?.deposited_native ?? 0, pair.symbol)}`} />}
        <KV k={t("Wallets earning")} v={(data?.holders ?? 0).toLocaleString("en-US")} />
        <KV k={t("Tax on a buy / a sell")} v={`${tax.buy_bps / 100}% / ${tax.sell_bps / 100}%`} />
      </dl>
      <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-line" aria-hidden>
        <span className="bg-accent" style={{ width: `${tax.dividend_bps / 100}%` }} />
        <span className="bg-ink/70" style={{ width: `${tax.creator_bps / 100}%` }} />
        <span className="bg-warn" style={{ width: `${tax.burn_bps / 100}%` }} />
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-muted">
        {split.map(([k, bps], i) =>
          bps > 0 ? (
            <span key={k} className="inline-flex items-center gap-1.5">
              <i className={cx("size-1.5 rounded-full", ["bg-accent", "bg-ink/70", "bg-warn"][i])} />
              {k} <b className="num font-medium text-ink">{bps / 100}%</b>
            </span>
          ) : null,
        )}
      </div>
      <p className={cx("mt-3 text-[12px] leading-relaxed", below ? "text-warn" : "text-muted")}>
        {below
          ? t("Dividends start at {n} {s} in a wallet. Below that it earns nothing, so tiny balances don't thin out everybody else's share.", { n: floor.toLocaleString("en-US"), s: cleanSymbol(tk.symbol) })
          : t("Every trade pays the tax. The holders' part is split by balance and sent to wallets in turn; claim yours here if you don't want to wait. The rates were fixed at launch.")}
      </p>
    </div>
  );
}

/** Where a dividend coin's creator part goes, and the form to move it for the two who may: that wallet, and the
 *  platform in a community takeover. */
export function CreatorPayoutCard({ tk }: { tk: TokenFull }) {
  const t = useT();
  const { address, busy, status, run } = useTxAction();
  const [next, setNext] = useState("");
  const on = tk.kind === "tax" && (tk.tax?.creator_bps ?? 0) > 0;
  const { data: made } = useQuery({
    queryKey: ["tax-factory", tk.address],
    // the factory that launched this token: earlier ones have their own
    queryFn: async () => {
      const factory = await chain().readContract({ address: tk.address as Hex, abi: taxTokenAbi, functionName: "factory" });
      return { factory, owner: await chain().readContract({ address: factory, abi: taxFactoryAbi, functionName: "owner" }) };
    },
    enabled: on && !!address,
    staleTime: Infinity,
  });
  const recipient = tk.creator_fee_recipient;
  const { data: rp } = useProfile(on ? recipient : undefined);
  if (!on) return null;
  const admin = !!address && made?.owner.toLowerCase() === address;
  const mine = !!address && address === recipient;
  const moved = recipient !== tk.creator;
  const to = normalizeAddress(next.trim());
  const move = () =>
    made &&
    run({
      title: t("Moving the creator's payout"),
      tx: { to: made.factory, data: encodeFunctionData({ abi: taxFactoryAbi, functionName: "setCreatorRecipient", args: [tk.address as Hex, to as Hex] }) },
      done: t("The creator's part now goes to that wallet."),
      onDone: () => setNext(""),
    });
  return (
    <div className="panel p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="label">{t("Creator's part goes to")}</span>
        {moved && <Badge tone="warn">{t("Not the creator")}</Badge>}
      </div>
      <div className="mt-2.5 text-[13px]">
        <Who address={recipient} name={rp?.name} avatar={rp?.avatar} size={20} className="font-medium text-ink" />
      </div>
      {admin || mine ? (
        <form
          className="mt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (to) void move();
          }}
        >
          <p className="text-[12px] leading-relaxed text-muted">
            {admin && !mine
              ? t("Community takeover: point the creator's part at whoever runs this token now. The holders' dividends can't be touched from here.")
              : t("Move your part to another wallet. Nothing else about the token changes.")}
          </p>
          <div className="mt-2 flex gap-2">
            <input
              value={next}
              onChange={(e) => setNext(e.target.value)}
              placeholder="0x…"
              spellCheck={false}
              aria-label={t("New wallet")}
              className="hex h-9 min-w-0 flex-1 rounded-full border border-line bg-panel-2 px-3.5 outline-none focus:border-accent"
            />
            <Button size="sm" className="h-9" disabled={busy || !to}>
              {t("Move")}
            </Button>
          </div>
          {!!next && !to && <p className="mt-1.5 text-[12px] text-down">{t("That isn't an address.")}</p>}
          <TxLine status={status} className="mt-2" />
        </form>
      ) : (
        <p className="mt-2 text-[12px] leading-relaxed text-muted">
          {moved ? t("The wallet that launched this token no longer collects.") : t("Only this wallet, or the platform in a community takeover, can move it.")}
        </p>
      )}
    </div>
  );
}

export function AboutCard({ tk }: { tk: TokenFull }) {
  const t = useT();
  const sym = cleanSymbol(tk.symbol);
  const quote = tokenQuote(tk);
  const addr = (a: string) => (
    <a href={explorerUrl.address(a)} target="_blank" rel="noreferrer" title={a} className="hex hover:text-ink">
      {shortAddr(a, 10, 8)}
    </a>
  );
  const rows: [string, ReactNode][] = [
    [
      t("Contract"),
      <Copy key="c" text={tk.address} className="justify-end">
        {shortAddr(tk.address, 10, 8)}
      </Copy>,
    ],
    [
      t("Pair"),
      <a key="q" href={explorerUrl.token(quote.address)} target="_blank" rel="noreferrer" className="inline-flex items-center justify-end gap-1.5 hover:text-ink">
        <QuoteIcon quote={quote} />
        <span translate="no">
          {sym} / {quote.symbol}
        </span>
      </a>,
    ],
  ];
  if (tk.pool) rows.push([tk.kind === "v3" ? t("Uniswap V3 pool") : t("Uniswap V2 pool"), addr(tk.pool)]);
  if (tk.curve) rows.push([t("Curve"), addr(tk.curve)]);
  if (tk.locker) rows.push([t("Liquidity locked in"), addr(tk.locker)]);
  rows.push([t("Total supply"), tk.total_supply.toLocaleString("en-US")]);
  if (tk.kind === "v3") {
    const c = tk.creator_share_bps / 100;
    rows.push([t("Trading fee"), t("{p}%: {c}% of it to the creator, {x}% to the platform", { p: V3_FEE_BPS / 100, c, x: 100 - c })]);
  } else if (tk.tax) {
    rows.push([t("Trading fee"), tk.graduated ? "0.3%" : `${tk.tax.curve_fee_bps / 100}%`]);
    rows.push([t("Tax on a buy / a sell"), `${tk.tax.buy_bps / 100}% / ${tk.tax.sell_bps / 100}%`]);
  }
  if (tk.creator_fee_recipient) {
    rows.push([t("Creator fees to"), addr(tk.creator_fee_recipient)]);
    rows.push([t("Creator fees earned"), `${num(tk.creator_fees)} ${NETWORK.symbol}`]);
  }
  rows.push([
    t("Launch"),
    <a key="tx" href={explorerUrl.tx(tk.tx_hash)} target="_blank" rel="noreferrer" className="hover:text-ink">
      {t("Block {n}", { n: tk.created_block.toLocaleString("en-US") })} ↗
    </a>,
  ]);
  return (
    <div className="panel p-4">
      <div className="label">{t("About {s}", { s: sym })}</div>
      <p className="mt-2 text-[13.5px] leading-relaxed break-words whitespace-pre-wrap text-muted">{tk.description || t("No description.")}</p>
      <dl className="mt-4 space-y-2.5 border-t border-line pt-4 text-[12.5px]">
        {rows.map(([k, v]) => (
          <KV key={k} k={k} v={v} />
        ))}
      </dl>
      <Link to={`/token/${tk.address}/fees`} className="label mt-4 inline-flex items-center gap-1 text-[10px] text-ink hover:text-accent">
        {t("Creator fees")} →
      </Link>
    </div>
  );
}

/** Coins the same wallet launched. */
export function DevTokens({ tk, tokens, loading, error }: { tk: TokenFull; tokens?: Token[]; loading: boolean; error: boolean }) {
  const t = useT();
  const money = useMoney();
  const { data: creator } = useProfile(tk.creator);
  const profile = creator ?? tk.creator_profile ?? null;
  const [newest, setNewest] = useState(true);
  if (loading && !tokens) return <Skeleton className="h-40" />;
  if (error && !tokens) return <Empty title={t("Couldn't load the dev's tokens")} sub={t("Try again in a moment.")} />;
  const list = [...(tokens ?? [])].sort((a, b) => (newest ? b.created_at - a.created_at : a.created_at - b.created_at));
  const here = tk.address.toLowerCase();
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-3 text-[13px] text-muted">
        <span className="flex flex-wrap items-center gap-1.5">
          {t("Launched by")}
          <Who address={tk.creator} name={profile?.name} avatar={profile?.avatar} size={18} className="font-medium text-ink" />
        </span>
        {list.length > 1 && <SortToggle newest={newest} onChange={setNewest} label={t("Launched")} />}
      </div>
      {list.length ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {list.map((x) => {
            const me = x.address.toLowerCase() === here;
            return (
              <Link
                key={x.address}
                to={`/token/${x.address.toLowerCase()}`}
                aria-current={me ? "page" : undefined}
                className={cx(
                  "flex items-center gap-3 rounded-[12px] border p-3 transition-colors",
                  me ? "border-accent/40 bg-accent-soft" : "border-line hover:border-line-2",
                )}
              >
                <TokenImage src={x.image} address={x.address} size={40} />
                <div className="min-w-0 flex-1">
                  <div translate="no" className="truncate text-[14.5px] font-semibold">
                    {cleanSymbol(x.symbol)}
                  </div>
                  <div className="truncate text-[12.5px] text-muted">
                    {x.name} · {me ? <>{t("This token")} · </> : null}
                    <Ago ts={x.created_at} />
                  </div>
                </div>
                <div className="space-y-1 text-right">
                  <div className="num text-[13.5px]">{money(x.mcap)}</div>
                  <StateBadge graduated={x.graduated} venue={x.venue} />
                </div>
              </Link>
            );
          })}
        </div>
      ) : (
        <Empty title={t("No tokens created.")} />
      )}
    </div>
  );
}
