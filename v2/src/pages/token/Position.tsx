import { useMemo, useState } from "react";
import { fromUnits } from "@/lib/chain/units";
import { useAccount, useErc20Balance } from "@/lib/chain/wallet";
import { cleanSymbol } from "@/components/token";
import { Badge, Button, cx, Empty, Skeleton } from "@/components/ui";
import { requestConnect } from "@/components/wallet";
import { explorerUrl, NETWORK } from "@/config/network";
import { useCoinUsd, useProfile, useTokenTrades, useUser } from "@/lib/api";
import { fmtUsd, tradesText } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { canRoute } from "@/lib/chain/swap";
import { isNative, tokenQuote } from "@/lib/quote";
import type { Trade } from "@/lib/types";
import { useTraderTrades } from "./api";
import { num, okbStr, positionFor, slippage, takeOutCostBps, toneOf } from "./lib";
import { PnlShareDialog } from "./PnlVideo";
import { useTrade } from "./trade";
import type { PositionView, TokenFull } from "./types";
import { Ago, thBase, UnitToggle, usePositionMoney } from "./ui";

// The connected wallet's position in the token: a card beside the trade panel (with quick sells) and the "My trades"
// tab.

/** The wallet's position and its trades in this token, including trades newer than the indexed position. */
export function useMyPosition(tk: TokenFull) {
  const { address } = useAccount();
  const me = address?.toLowerCase() ?? "";
  const a = tk.address.toLowerCase();
  const user = useUser(me || undefined);
  const own = useTraderTrades(a, me || undefined);
  const recent = useTokenTrades(a, 100);
  const { data: bal } = useErc20Balance(tk.address, address, 2000);
  const trades = useMemo(() => {
    if (!me) return [];
    const seen = new Set<string>();
    const k = (x: Trade) => `${x.tx_hash.toLowerCase()}:${x.is_buy ? 1 : 0}`;
    return [...(own.data ?? []), ...(recent.data ?? []).filter((x) => x.trader.toLowerCase() === me)]
      .filter((x) => (seen.has(k(x)) ? false : (seen.add(k(x)), true)))
      .sort((x, y) => y.ts - x.ts || y.id - x.id);
  }, [own.data, recent.data, me]);
  const api = user.data?.positions.find((p) => p.address.toLowerCase() === a) as PositionView | undefined;
  const position = useMemo(() => {
    // Trades that landed after the indexed position was worked out are added on top of it.
    const extra = api ? trades.filter((x) => x.ts > (api.lastTrade ?? 0)) : trades;
    const p = positionFor(api, tk, extra, bal !== undefined ? fromUnits(bal) : undefined);
    return p && (p.trades > 0 || p.balance > 0) ? p : undefined;
  }, [api, trades, tk, bal]);
  return {
    me,
    position,
    trades,
    isLoading: !!me && (user.isLoading || own.isLoading) && !trades.length,
    isError: !!me && user.isError && own.isError,
  };
}

/** "Share PnL": a short video of the wallet's trades in the token (PnlVideo.tsx). */
export function SharePnl({ tk, position, large }: { tk: TokenFull; position: PositionView; large?: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const { me, trades } = useMyPosition(tk);
  const prof = useProfile(me || undefined).data;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)} className={large ? "h-9" : "h-8 px-2.5"}>
        ↗ {t("Share PnL")}
      </Button>
      {open && (
        <PnlShareDialog
          open
          onClose={() => setOpen(false)}
          tk={tk}
          position={position}
          trades={trades}
          trader={{ address: me, name: prof?.name, avatar: prof?.avatar }}
        />
      )}
    </>
  );
}

const QUICK = [10, 20, 50, 100];

/** The card above the trade panel: PnL, value, and one-click sells. Hidden when the wallet never traded the token. */
export function PositionCard({ tk }: { tk: TokenFull }) {
  const t = useT();
  const { position: p } = useMyPosition(tk);
  const { unit, amount, signed } = usePositionMoney();
  const slip = slippage.use();
  // Sells pay out in OKB where the pair can be reached with it (lib/chain/swap.ts), else in the pair's token.
  const pair = tokenQuote(tk);
  const tr = useTrade(tk, "sell", 0n, slip, isNative(pair) || canRoute(pair.address) ? "okb" : "pair");
  const [status, setStatus] = useState<{ tone: "info" | "ok" | "error"; text: string; hash?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!p) return null;
  const sym = cleanSymbol(tk.symbol);
  const okbSub = (x: number) => (unit === "okb" ? "" : okbStr(x));
  const cost = takeOutCostBps(p);
  const sell = async (bps: number) => {
    const bal = tr.coinBal ?? 0n;
    const amt = bps >= 10000 ? bal : (bal * BigInt(bps)) / 10000n;
    if (amt <= 0n) return setStatus({ tone: "error", text: t("Nothing to sell") });
    setBusy(true);
    setStatus({ tone: "info", text: t("Preparing…") });
    try {
      const r = await tr.execute("sell", amt, slip, (text, hash) => setStatus({ tone: "info", text, hash }));
      if (r.kind === "ok")
        setStatus({ tone: "ok", text: r.received !== undefined ? t("Sold! You got {x}", { x: amount(r.received) }) : t("Sold!"), hash: r.hash });
      else if (r.kind === "cancelled") setStatus(null);
      else setStatus({ tone: "error", text: r.text, hash: r.hash });
    } finally {
      setBusy(false);
    }
  };
  const btn =
    "h-8 rounded-full border border-down/40 font-mono text-[11.5px] text-down transition hover:bg-down hover:text-bg disabled:cursor-not-allowed disabled:border-line disabled:text-subtle disabled:hover:bg-transparent";
  return (
    <div className="panel p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <span className="label">{t("Your position")}</span>
        <div className="flex items-center gap-2">
          <UnitToggle />
          <SharePnl tk={tk} position={p} />
        </div>
      </div>
      <div className="mt-4 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[12px] text-muted">{t("Total PnL")}</div>
          <div className={cx("num display truncate text-[26px] leading-tight", toneOf(p.pnl))}>{signed(p.pnl)}</div>
        </div>
        <Badge tone={p.pnl > 0 ? "up" : p.pnl < 0 ? "down" : "muted"} className="mb-1 h-6 text-[11px]">
          {p.pnlPct >= 0 ? "+" : ""}
          {p.pnlPct.toFixed(1)}%
        </Badge>
      </div>
      <div className="mt-4 grid grid-cols-3 divide-x divide-line rounded-[12px] border border-line bg-panel-2 py-3">
        {(
          [
            [t("Balance"), amount(p.value), `${num(p.balance)} ${sym} · ${t("after sell fees")}`],
            [t("Bought"), amount(p.spent), okbSub(p.spent)],
            [t("Sold"), amount(p.received), okbSub(p.received)],
          ] as const
        ).map(([k, v, sub]) => (
          <div key={k} className="min-w-0 px-3">
            <div className="label truncate text-[9.5px]">{k}</div>
            <div className="num mt-1 truncate text-[14px]">{v}</div>
            {sub && <div className="num truncate text-[11px] text-muted">{sub}</div>}
          </div>
        ))}
      </div>
      {p.balance > 0 && (
        <div className="mt-3 grid grid-cols-4 gap-1.5">
          <button
            type="button"
            disabled={busy || cost === null}
            onClick={() => cost !== null && sell(cost)}
            title={
              cost === null
                ? t("Your cost is already out, or this bag is worth less than it")
                : t("Sell about {x} worth to take out what you put in", { x: amount(p.spent - p.received) })
            }
            className={cx(btn, "col-span-4")}
          >
            {t("Take out cost")}
          </button>
          {QUICK.map((q) => (
            <button key={q} type="button" disabled={busy} onClick={() => sell(q * 100)} className={btn}>
              {q}%
            </button>
          ))}
        </div>
      )}
      {status && (
        <p
          role="status"
          className={cx("mt-2 text-[12px] leading-snug", status.tone === "error" ? "text-down" : status.tone === "ok" ? "text-up" : "text-muted")}
        >
          {status.text}
          {status.hash && (
            <a href={explorerUrl.tx(status.hash)} target="_blank" rel="noreferrer" className="ml-1.5 underline underline-offset-2">
              {t("View")}
            </a>
          )}
        </p>
      )}
    </div>
  );
}

/** The "My trades" tab: the full PnL breakdown and every trade. */
export function MyTrades({ tk }: { tk: TokenFull }) {
  const t = useT();
  const coinUsd = useCoinUsd();
  const { me, position: p, trades, isLoading, isError } = useMyPosition(tk);
  const { amount, signed } = usePositionMoney();
  const sym = cleanSymbol(tk.symbol);
  if (!me)
    return (
      <Empty
        title={t("Log in to see your trades in {s}.", { s: sym })}
        action={
          <Button size="sm" onClick={requestConnect}>
            {t("Log in")}
          </Button>
        }
      />
    );
  if (isLoading) return <Skeleton className="h-40" />;
  if (isError) return <Empty title={t("Couldn't load your trades")} sub={t("Try again in a moment.")} />;
  if (!p) return <Empty title={t("You haven't traded {s} yet.", { s: sym })} />;
  const figs: [string, string, string, string?][] = [
    [t("Balance"), amount(p.value), "", `${num(p.balance)} ${sym} · ${t("after sell fees")}`],
    [t("Avg entry mcap"), p.avgEntryMcap ? amount(p.avgEntryMcap) : "—", ""],
    [t("Bought"), amount(p.spent), ""],
    [t("Sold"), amount(p.received), ""],
    [t("Realized"), signed(p.realized), toneOf(p.realized)],
    [t("Unrealized"), signed(p.unrealized), toneOf(p.unrealized)],
  ];
  const grid = "grid grid-cols-[.8fr_1fr_1fr_1fr_1fr_.8fr_22px] items-center gap-2";
  return (
    <div className="space-y-3">
      <div className="rounded-[12px] border border-line bg-panel-2 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="label">{t("Total PnL")}</div>
            <div className={cx("num display mt-1 text-[30px] leading-none", toneOf(p.pnl))}>{signed(p.pnl)}</div>
            <div className={cx("num mt-1.5 text-[12.5px]", toneOf(p.pnl))}>
              {p.pnlPct >= 0 ? "+" : ""}
              {p.pnlPct.toFixed(2)}% <span className="text-muted">· {tradesText(t, p.trades)}</span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <UnitToggle />
            <SharePnl tk={tk} position={p} large />
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          {figs.map(([k, v, tone, sub]) => (
            <div key={k} className="min-w-0 rounded-[10px] border border-line bg-panel px-3 py-2.5">
              <div className="label truncate text-[9.5px]">{k}</div>
              <div className={cx("num mt-1 truncate text-[14px]", tone || "text-ink")}>{v}</div>
              {sub && <div className="num truncate text-[11px] text-muted">{sub}</div>}
            </div>
          ))}
        </div>
      </div>
      {trades.length > 0 && (
        <div className="overflow-x-auto rounded-[12px] border border-line">
          <div className="min-w-[560px]">
            <div className={cx(grid, "bg-panel-2 px-4 py-2.5")}>
              <span className={thBase}>{t("Type")}</span>
              <span className={cx(thBase, "text-right")}>{NETWORK.symbol}</span>
              <span className={cx(thBase, "text-right")}>{t("Value")}</span>
              <span className={cx(thBase, "truncate text-right")}>{sym}</span>
              <span className={cx(thBase, "text-right")}>{t("Mcap")}</span>
              <span className={cx(thBase, "text-right")}>{t("Time")}</span>
              <span />
            </div>
            {trades.map((x) => (
              <div key={`${x.tx_hash}:${x.id}`} className={cx(grid, "group border-t border-line px-4 py-2.5 text-[13px] transition-colors hover:bg-panel-2")}>
                <span>
                  <Badge tone={x.is_buy ? "up" : "down"}>{x.is_buy ? t("Buy") : t("Sell")}</Badge>
                </span>
                <span className="num text-right">{num(x.eth)}</span>
                <span className="num text-right text-muted">{coinUsd > 0 ? fmtUsd(x.eth * coinUsd) : "—"}</span>
                <span className="num text-right">{num(x.amount)}</span>
                <span className="num text-right text-muted">{amount(x.price * tk.total_supply)}</span>
                <Ago ts={x.ts} className="text-right text-[12px] text-subtle" />
                <a
                  href={explorerUrl.tx(x.tx_hash)}
                  target="_blank"
                  rel="noreferrer"
                  className="text-right text-subtle group-hover:text-ink"
                  aria-label={t("Transaction")}
                >
                  ↗
                </a>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
