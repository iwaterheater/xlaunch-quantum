import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Link } from "react-router";
import { shortError } from "@/lib/chain/errors";
import { useAccount } from "@/lib/chain/wallet";
import { cleanSymbol } from "@/components/token";
import { Avatar, Badge, cx, Skeleton, TokenImage } from "@/components/ui";
import { requestConnect } from "@/components/wallet";
import { explorerUrl, NETWORK } from "@/config/network";
import { useCoinUsd, useMoney, useProfile, useTokenCalls, useTokenCandles, useTokenTrades, useUser } from "@/lib/api";
import { ago, fmtUsd, shortAddr, shortDate } from "@/lib/format";
import { useT } from "@/lib/i18n";
import type { Profile, Trade } from "@/lib/types";
import { useFollow, useSocial } from "../profile/api";
import { useTraderTrades } from "./api";
import { num, pctStr, shareStr, signedWith, toneOf, tradeAmountUnit } from "./lib";
import { PnlShareDialog } from "./PnlVideo";
import type { PositionView, TokenFull } from "./types";
import { Ago, Fig, Sheet, SortToggle } from "./ui";

// The side sheet that opens when you click a trader anywhere on the token page: their PnL in this token,
// their buys and sells on a small chart, their calls, and every trade they made in it.

let current: { address: string; profile?: Profile | null } | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
export const openTrader = (address: string, profile?: Profile | null) => {
  current = { address: address.toLowerCase(), profile };
  emit();
};
export const closeTrader = () => {
  current = null;
  emit();
};
const useCurrent = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => current,
  );

/** Avatar and name of a wallet, no link. */
export function Ident({
  address,
  profile,
  className,
  size = 22,
  you,
}: {
  address: string;
  profile?: Profile | null;
  className?: string;
  size?: number;
  you?: boolean;
}) {
  const t = useT();
  return (
    <span className={cx("inline-flex min-w-0 items-center gap-2", className)}>
      <Avatar src={profile?.avatar} address={address} size={size} />
      <span className={cx("truncate", profile?.name ? "" : "hex text-[12px] text-muted")}>{profile?.name || shortAddr(address)}</span>
      {you && (
        <Badge tone="accent" className="h-[18px] px-1.5 text-[9px]">
          {t("You")}
        </Badge>
      )}
    </span>
  );
}

/** A trader's name as a button that opens their sheet. */
export function TraderLink({
  address,
  profile,
  className,
  size = 22,
  you,
}: {
  address: string;
  profile?: Profile | null;
  className?: string;
  size?: number;
  you?: boolean;
}) {
  return (
    <button type="button" onClick={() => openTrader(address, profile)} className={cx("inline-flex min-w-0 text-left hover:text-accent", className)}>
      <Ident address={address} profile={profile} size={size} you={you} />
    </button>
  );
}

/** Rendered once by the page; shows the sheet for whoever was clicked. */
export function TraderSheetHost({ tk }: { tk: TokenFull }) {
  const cur = useCurrent();
  useEffect(() => () => closeTrader(), []);
  if (!cur) return null;
  return <TraderSheet key={cur.address} tk={tk} address={cur.address} known={cur.profile} />;
}

/** Average market cap of a set of trades, weighted by size. */
function avgMcap(trades: Trade[], supply: number) {
  const amt = trades.reduce((s, x) => s + x.amount, 0);
  return amt ? (trades.reduce((s, x) => s + x.price * x.amount, 0) / amt) * supply : 0;
}

export function FollowButton({ address, onError }: { address: string; onError: (msg: string) => void }) {
  const t = useT();
  const { address: me } = useAccount();
  const social = useSocial(address);
  const follow = useFollow(address);
  const [busy, setBusy] = useState(false);
  const on = !!social.data?.followedBy;
  const click = async () => {
    if (!me) return requestConnect();
    setBusy(true);
    try {
      await follow(!on);
    } catch (e) {
      onError(shortError(e, t("Couldn't update follow")));
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      onClick={click}
      disabled={busy}
      className={cx(
        "group inline-flex h-8 min-w-[84px] items-center justify-center gap-1 rounded-full px-3.5 text-[12.5px] font-semibold transition disabled:opacity-60",
        on ? "border border-line-2 text-ink hover:border-down/50 hover:text-down" : "bg-ink text-bg hover:opacity-90",
      )}
    >
      {busy ? (
        "…"
      ) : on ? (
        <>
          <span className="group-hover:hidden">{t("Following")}</span>
          <span className="hidden group-hover:inline">{t("Unfollow")}</span>
        </>
      ) : (
        <>+ {t("Follow")}</>
      )}
    </button>
  );
}

function TraderSheet({ tk, address, known }: { tk: TokenFull; address: string; known?: Profile | null }) {
  const t = useT();
  const money = useMoney();
  const coinUsd = useCoinUsd();
  const a = tk.address.toLowerCase();
  const sym = cleanSymbol(tk.symbol);
  const supply = tk.total_supply;
  const { address: me } = useAccount();
  const isMe = !!me && me.toLowerCase() === address;
  const profile = useProfile(address).data ?? known ?? null;
  const own = useTraderTrades(a, address);
  const recent = useTokenTrades(a, 100);
  const user = useUser(address);
  const calls = useTokenCalls(a);
  const [allCalls, setAllCalls] = useState(false);
  const [newest, setNewest] = useState(true);
  const unit = tradeAmountUnit.use();
  const [err, setErr] = useState("");
  const [share, setShare] = useState(false);

  const trades = useMemo(() => {
    const seen = new Set<string>();
    const k = (x: Trade) => `${x.tx_hash.toLowerCase()}:${x.is_buy ? 1 : 0}`;
    const mine = (recent.data ?? []).filter((x) => x.trader.toLowerCase() === address);
    return [...(own.data ?? []), ...mine].filter((x) => (seen.has(k(x)) ? false : (seen.add(k(x)), true))).sort((x, y) => y.ts - x.ts || y.id - x.id);
  }, [own.data, recent.data, address]);

  const apiPos = user.data?.positions.find((p) => p.address.toLowerCase() === a) as PositionView | undefined;
  const pos = useMemo<PositionView | undefined>(() => {
    if (apiPos || !trades.length) return apiPos;
    // Not in their positions yet (the indexer is a few seconds behind): work it out from the trades.
    const buys = trades.filter((x) => x.is_buy);
    const sells = trades.filter((x) => !x.is_buy);
    const bought = buys.reduce((s, x) => s + x.amount, 0);
    const sold = sells.reduce((s, x) => s + x.amount, 0);
    const spent = buys.reduce((s, x) => s + x.eth, 0);
    const received = sells.reduce((s, x) => s + x.eth, 0);
    const balance = Math.max(0, bought - sold);
    const cost = bought > 0 ? spent / bought : 0;
    const value = balance * tk.price;
    const realized = received - cost * Math.min(sold, bought);
    const unrealized = value - cost * balance;
    const ts = trades.map((x) => x.ts);
    return {
      address: a,
      name: tk.name,
      symbol: tk.symbol,
      image: tk.image,
      hidden: false,
      graduated: !!tk.graduated,
      balance,
      value,
      value24h: 0,
      mcap: tk.mcap,
      avgEntryMcap: avgMcap(buys, supply),
      bought,
      sold,
      spent,
      received,
      realized,
      unrealized,
      pnl: realized + unrealized,
      pnlPct: spent > 0 ? ((realized + unrealized) / spent) * 100 : 0,
      firstBuy: buys.length ? Math.min(...buys.map((x) => x.ts)) : Math.min(...ts),
      lastTrade: Math.max(...ts),
      trades: trades.length,
      open: balance > 0,
    };
  }, [apiPos, trades, tk, a, supply]);

  const theirCalls = useMemo(
    () => (calls.data ?? []).filter((c) => c.address.toLowerCase() === address).sort((x, y) => y.created_at - x.created_at),
    [calls.data, address],
  );
  const buys = trades.filter((x) => x.is_buy);
  const sells = trades.filter((x) => !x.is_buy);
  const avgBuy = pos?.avgEntryMcap || avgMcap(buys, supply);
  const avgSell = avgMcap(sells, supply);
  const sharePct = pos && supply ? (pos.balance / supply) * 100 : 0;
  const now = Date.now() / 1000;
  const heldFor = pos?.firstBuy ? ago(pos.open ? pos.firstBuy : now - ((pos.lastTrade ?? pos.firstBuy) - pos.firstBuy), now) : "—";
  const signed = (x: number) => signedWith(money, x);
  const usd = (x: number) => (coinUsd > 0 ? fmtUsd(x * coinUsd) : "—");
  const okb = (x: number) => `${num(x)} ${NETWORK.symbol}`;
  const loadingTrades = !own.data && own.isLoading;
  const loadingPos = !pos && !user.data && user.isLoading;
  const name = profile?.name || shortAddr(address);
  const profileUrl = `/profile/${address}`;
  const flash = (m: string) => {
    setErr(m);
    setTimeout(() => setErr(""), 3500);
  };

  const rows = newest ? trades : [...trades].reverse();

  const figs = pos
    ? [
        { k: t("Unrealized"), v: pos.open ? signed(pos.unrealized) : t("Sold all"), tone: pos.open ? toneOf(pos.unrealized) : "text-muted" },
        { k: t("Realized"), v: pos.received ? signed(pos.realized) : t("Holding"), tone: pos.received ? toneOf(pos.realized) : "text-muted" },
        { k: t("Trades"), v: `${buys.length} / ${sells.length}`, sub: t("buys / sells") },
        { k: t("Holding"), v: money(pos.value), sub: `${num(pos.balance)} ${sym}` },
        { k: t("Share of supply"), v: shareStr(sharePct), bar: sharePct },
        { k: t("Held for"), v: heldFor },
        { k: t("Bought"), v: money(pos.spent), sub: avgBuy ? t("avg {m}", { m: money(avgBuy) }) : undefined, tone: "text-up" },
        {
          k: t("Sold"),
          v: money(pos.received),
          sub: avgSell ? t("avg {m}", { m: money(avgSell) }) : undefined,
          tone: pos.received ? "text-down" : "text-muted",
        },
      ]
    : [];

  const grid = "grid grid-cols-[.9fr_.7fr_.9fr_.9fr_.9fr_18px] items-center gap-2";
  return (
    <Sheet onClose={closeTrader} label={t("Trades in {s}", { s: sym })}>
      <div className="flex items-center gap-3 border-b border-line px-5 pt-5 pb-4">
        <Link to={profileUrl} onClick={closeTrader} className="shrink-0" aria-label={t("View profile")}>
          <Avatar src={profile?.avatar} address={address} size={46} />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <Link to={profileUrl} onClick={closeTrader} className={cx("min-w-0 truncate text-[16px] font-semibold hover:text-accent", !profile?.name && "hex")}>
              {name}
            </Link>
            {isMe && <Badge tone="accent">{t("You")}</Badge>}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[12px] text-muted">
            <TokenImage src={tk.image} address={tk.address} size={16} rounded="rounded-[4px]" />
            <span className="truncate">{sym}</span>
            <span className="text-subtle">·</span>
            <span className="num">{money(tk.mcap)}</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {!isMe && <FollowButton address={address} onError={flash} />}
          {pos && (
            <button
              type="button"
              onClick={() => setShare(true)}
              aria-label={t("Share PnL")}
              title={t("Share PnL")}
              className="grid size-8 place-items-center rounded-full border border-line text-muted transition hover:border-line-2 hover:text-ink"
            >
              ↗
            </button>
          )}
          <button
            type="button"
            onClick={closeTrader}
            aria-label={t("Close")}
            className="grid size-8 place-items-center rounded-full text-muted transition hover:bg-panel-2 hover:text-ink"
          >
            ✕
          </button>
        </div>
      </div>
      {err && <p className="border-b border-line bg-down/10 px-5 py-2 text-[12.5px] text-down">{err}</p>}
      {pos && share && (
        <PnlShareDialog
          open
          onClose={() => setShare(false)}
          tk={tk}
          position={pos}
          trades={trades}
          trader={{ address, name: profile?.name, avatar: profile?.avatar }}
        />
      )}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {loadingTrades ? (
          <div className="space-y-3 p-5">
            <Skeleton className="h-[150px]" />
            <Skeleton className="h-24" />
          </div>
        ) : own.isError && !trades.length ? (
          <p className="p-8 text-center text-[13.5px] text-down">{t("Couldn't load their trades. Try again in a moment.")}</p>
        ) : !pos && !trades.length ? (
          <p className="p-8 text-center text-[13.5px] text-muted">{t("No trades in {s} yet.", { s: sym })}</p>
        ) : (
          <>
            <MiniChart tk={tk} trades={trades} avgBuy={avgBuy} />
            {loadingPos && <Skeleton className="mx-5 mb-4 h-[190px]" />}
            {pos && (
              <div className="px-5 pb-4">
                <div className="flex items-end justify-between gap-3">
                  <div>
                    <div className="label">{t("Total PnL")}</div>
                    <div className={cx("num display mt-1 text-[28px] leading-none", toneOf(pos.pnl))}>{signed(pos.pnl)}</div>
                  </div>
                  <Badge tone={pos.pnl > 0 ? "up" : pos.pnl < 0 ? "down" : "muted"} className="h-6 text-[11px]">
                    {pctStr(pos.pnlPct)}
                  </Badge>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-2 min-[420px]:grid-cols-3">
                  {figs.map((f) => (
                    <Fig key={f.k} k={f.k} v={f.v} sub={f.sub} tone={f.tone} bar={f.bar} />
                  ))}
                </div>
                <Link
                  to={profileUrl}
                  onClick={closeTrader}
                  className="mt-3 flex h-9 items-center justify-center gap-1.5 rounded-full border border-line-2 text-[13px] font-semibold transition hover:border-ink"
                >
                  {t("View profile")} →
                </Link>
              </div>
            )}
            {theirCalls.length > 0 && (
              <div className="space-y-2 px-5 pb-4">
                {(allCalls ? theirCalls : theirCalls.slice(0, 2)).map((c) => (
                  <div key={c.id} className="rounded-[12px] border border-line bg-panel-2 px-3.5 py-3">
                    <div className="flex items-center gap-2">
                      <Avatar src={profile?.avatar} address={address} size={20} />
                      <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold">{name}</span>
                      <Badge>{t("Call")}</Badge>
                      <Ago ts={c.created_at} className="shrink-0 text-[11.5px] text-subtle" />
                    </div>
                    <p className="mt-1.5 text-[14px] leading-snug font-medium break-words whitespace-pre-wrap">{c.text}</p>
                    {c.mcap > 0 && <div className="num mt-1 text-[11.5px] text-muted">{t("Called at {m}", { m: money(c.mcap) })}</div>}
                  </div>
                ))}
                {theirCalls.length > 2 && (
                  <button type="button" onClick={() => setAllCalls((v) => !v)} className="label ml-auto block text-[10px] hover:text-ink">
                    {allCalls ? t("Show less") : t("Show all {n}", { n: theirCalls.length })}
                  </button>
                )}
              </div>
            )}
            {rows.length > 0 && (
              <div className="border-t border-line">
                <div className={cx(grid, "bg-panel-2 px-5 py-2.5")}>
                  <SortToggle newest={newest} onChange={setNewest} />
                  <span className="label text-[10px]">{t("Type")}</span>
                  <button
                    type="button"
                    onClick={() => tradeAmountUnit.set(unit === "usd" ? "okb" : "usd")}
                    title={unit === "usd" ? t("Show in {s}", { s: NETWORK.symbol }) : t("Show in USD")}
                    className="label justify-self-end text-[10px] hover:text-ink"
                  >
                    {unit === "usd" ? "USD" : NETWORK.symbol} ⇄
                  </button>
                  <span className="label truncate text-right text-[10px]">{sym}</span>
                  <span className="label text-right text-[10px]">{t("Mcap")}</span>
                  <span />
                </div>
                {rows.map((x) => (
                  <div key={`${x.id}:${x.tx_hash}`} className={cx(grid, "group border-t border-line px-5 py-2.5 text-[12.5px]")}>
                    <Ago ts={x.ts} className="text-[12px] text-subtle" />
                    <span className={cx("font-medium", x.is_buy ? "text-up" : "text-down")}>{x.is_buy ? t("Buy") : t("Sell")}</span>
                    <span className="num text-right" title={unit === "usd" ? okb(x.eth) : usd(x.eth)}>
                      {unit === "usd" ? usd(x.eth) : num(x.eth)}
                    </span>
                    <span className="num text-right">{num(x.amount)}</span>
                    <span className="num text-right text-muted">{money(x.price * supply)}</span>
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
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------- their trades on a small chart
const STEPS = [1, 10, 30, 60, 300, 900, 3600, 14400, 86400];
const MAX_BARS = 160;
const W = 420;
const H = 150;
const PAD = { l: 8, r: 56, t: 14, b: 20 };
const BUMP = 15;
const LIFTS = Array.from({ length: 17 }, (_, i) => Math.ceil(i / 2) * (i % 2 ? BUMP : -BUMP));

function MiniChart({ tk, trades, avgBuy }: { tk: TokenFull; trades: Trade[]; avgBuy: number }) {
  const t = useT();
  const money = useMoney();
  const now = Date.now() / 1000;
  const first = trades.length ? Math.min(...trades.map((x) => x.ts)) : now - 3600;
  const start = first - Math.max(60, now - first) * 0.08;
  const step = STEPS.find((s) => (now - start) / s <= MAX_BARS) ?? STEPS[STEPS.length - 1];
  const { data, isLoading } = useTokenCandles(tk.address, step);
  const supply = tk.total_supply;
  const line = (data ?? []).filter((c) => c.time >= start - step).map((c) => ({ t: c.time, v: c.close * supply }));
  if (line.length) line.push({ t: now, v: line[line.length - 1].v });
  if (line.length < 2) return isLoading ? <Skeleton className="mx-5 my-3 h-[130px]" /> : <div className="h-4" />;
  const t0 = Math.min(start, line[0].t);
  const x = (s: number) => PAD.l + ((s - t0) / (now - t0 || 1)) * (W - PAD.l - PAD.r);
  // room for one buy and one sell in every stretch as wide as a mark: a bot's hundreds of trades would cover the line
  const taken = new Set<string>();
  const dots = [...trades]
    .sort((a, b) => a.ts - b.ts)
    .map((x) => ({ t: x.ts, v: x.price * supply, buy: !!x.is_buy, lift: 0 }))
    .filter((d) => {
      const key = `${Math.floor(x(d.t) / BUMP)}:${d.buy}`;
      return !taken.has(key) && !!taken.add(key);
    });
  const all = [...line.map((p) => p.v), ...dots.map((d) => d.v), ...(avgBuy ? [avgBuy] : [])];
  let lo = Math.min(...all);
  let hi = Math.max(...all);
  const pad = (hi - lo || hi || 1) * 0.1;
  lo -= pad;
  hi += pad;
  const y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo || 1)) * (H - PAD.t - PAD.b);
  const d = line.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`).join("");
  const up = line[line.length - 1].v >= line[0].v;
  const col = up ? "var(--up)" : "var(--down)";
  // Marks that would sit on top of each other go to the nearest free height, up or down, inside the chart.
  const placed: { x: number; y: number }[] = [];
  for (const p of dots) {
    const px = x(p.t);
    const py = y(p.v);
    const free = (lift: number) =>
      py - lift >= 9 && py - lift <= H - PAD.b && !placed.some((q) => Math.abs(q.x - px) < BUMP && Math.abs(q.y - (py - lift)) < BUMP);
    p.lift = LIFTS.find(free) ?? 0;
    placed.push({ x: px, y: py - p.lift });
  }
  const tick = (s: number) => {
    const dt = new Date(s * 1000);
    return now - t0 > 86400 ? shortDate(s) : `${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`;
  };
  return (
    <div className="px-3 pt-3 pb-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={t("Their buys and sells on the chart")}>
        {[0.25, 0.5, 0.75].map((f) => (
          <line
            key={f}
            x1={PAD.l}
            x2={W - PAD.r}
            y1={PAD.t + f * (H - PAD.t - PAD.b)}
            y2={PAD.t + f * (H - PAD.t - PAD.b)}
            stroke="var(--line)"
            strokeWidth="1"
          />
        ))}
        <path d={`${d}L${x(now).toFixed(1)} ${H - PAD.b}L${x(line[0].t).toFixed(1)} ${H - PAD.b}Z`} fill={col} opacity="0.08" />
        <path d={d} fill="none" stroke={col} strokeWidth="1.6" strokeLinejoin="round" />
        {avgBuy > 0 && (
          <g>
            <title>{t("avg buy")}</title>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(avgBuy)} y2={y(avgBuy)} stroke="var(--gold)" strokeWidth="1" strokeDasharray="3 3" />
            <rect x={W - PAD.r + 3} y={y(avgBuy) - 8} width={PAD.r - 4} height="16" rx="4" fill="var(--gold-soft)" />
            <text x={W - PAD.r + 6} y={y(avgBuy) + 3.5} fontSize="9.5" fontWeight="600" fill="var(--gold)" fontFamily="var(--font-mono)">
              {money(avgBuy)}
            </text>
          </g>
        )}
        <text x={W - PAD.r + 6} y={PAD.t + 4} fontSize="9.5" fill="var(--subtle)" fontFamily="var(--font-mono)">
          {money(hi - pad)}
        </text>
        <text x={W - PAD.r + 6} y={H - PAD.b} fontSize="9.5" fill="var(--subtle)" fontFamily="var(--font-mono)">
          {money(Math.max(0, lo + pad))}
        </text>
        <text x={PAD.l} y={H - 5} fontSize="9.5" fill="var(--subtle)" fontFamily="var(--font-mono)">
          {tick(t0)}
        </text>
        <text x={W - PAD.r} y={H - 5} fontSize="9.5" fill="var(--subtle)" textAnchor="end" fontFamily="var(--font-mono)">
          {tick(now)}
        </text>
        {dots.map((p, i) => (
          <g key={i} transform={`translate(${x(p.t).toFixed(1)} ${(y(p.v) - p.lift).toFixed(1)})`}>
            {!!p.lift && <line y1="0" y2={p.lift} stroke={p.buy ? "var(--up)" : "var(--down)"} strokeWidth="1" opacity="0.5" />}
            <circle r="7.5" fill={p.buy ? "var(--up)" : "var(--down)"} stroke="var(--panel)" strokeWidth="1.5" />
            <text y="3.2" fontSize="8.5" fontWeight="800" fill="var(--bg)" textAnchor="middle">
              {p.buy ? "B" : "S"}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}
