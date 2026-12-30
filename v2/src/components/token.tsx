import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";
import { BRAND, PLATFORM_TOKEN } from "@/config/brand";
import { V3_FEE_BPS } from "@/config/contracts";
import { NETWORK } from "@/config/network";
import type { Token, Trade } from "@/lib/types";
import { useCoinUsd, useMoney } from "@/lib/api";
import { ago, duration, fmtInt, fmtNum, fmtPrice, period } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { useWatchlist } from "@/lib/watch";
import { safeUrl, socialUrl } from "@/pages/token/lib";
import { tokenQuote } from "@/lib/quote";
import { LogoMark } from "./brand/Mark";
import { CurveProgress, cx, Delta, QuoteIcon, TokenImage } from "./ui";

// Shared token pieces: the card on boards, the row in tables, the line in a trade tape.

/** How far a coin is on the way to graduation, 0..1. */
export const progressOf = (tk: Pick<Token, "graduated" | "progress">) => (tk.graduated ? 1 : Math.min(1, (tk.progress || 0) / 100));

export const cleanSymbol = (s?: string | null) => (s ?? "").replace(/^\$+/, "");

/** What a trade costs in this coin's own fees, buy and sell: the pool's or the curve's fee plus a dividend coin's tax,
 *  in percent. */
export function feeOf(tk: Pick<Token, "kind" | "graduated" | "tax">): [number, number] {
  if (!tk.tax) return [V3_FEE_BPS / 100, V3_FEE_BPS / 100];
  const base = tk.graduated ? 0.3 : tk.tax.curve_fee_bps / 100;
  return [base + tk.tax.buy_bps / 100, base + tk.tax.sell_bps / 100];
}
const feeText = ([buy, sell]: [number, number]) => (buy === sell ? `${+buy.toFixed(2)}%` : `${+buy.toFixed(2)} / ${+sell.toFixed(2)}%`);

/**
 * A coin on a board: who it is and its links, what sets it apart, its price over the last day edge to edge, then market
 * cap with its 24h change, volume, holders and what a trade costs.
 *
 * `capLabel` replaces "Market cap · change · 24h" over the cap (the launch preview says "Starting mcap"). `capIn` says
 * the cap is counted in another coin than OKB, with its dollar price (0: unknown), for the launch preview.
 */
export function TokenCard({ tk, i = 0, capLabel, capIn }: { tk: Token; i?: number; capLabel?: string; capIn?: { symbol: string; usd: number } }) {
  const t = useT();
  const money = useMoney();
  const ch = tk.change24h;
  const links = [
    { href: socialUrl(tk.twitter, "https://x.com/"), label: "X", icon: ICON.x },
    { href: safeUrl(tk.website), label: t("Website"), icon: ICON.web },
    { href: socialUrl(tk.telegram, "https://t.me/"), label: t("Telegram"), icon: ICON.tg },
  ]
    .filter((l) => l.href)
    .slice(0, 1); // one link at most, so the name keeps its room six cards to a row
  const tags: CardTag[] = [];
  if (tk.address === PLATFORM_TOKEN)
    tags.push({
      kind: "own",
      label: (
        <>
          <LogoMark size={11} still mono />
          {t("Platform token")}
        </>
      ),
      tip: (
        <>
          <span className="block font-medium text-ink">{t("{brand}'s own token.", { brand: BRAND })}</span>
          <span className="mt-1 block text-muted">{t("Platform fees will be used for buyback and burn.")}</span>
        </>
      ),
    });
  tags.push(pairTag(tk));
  if (tk.quantum) tags.push({ kind: "sign", label: <ShieldIcon /> });
  if (tk.kind === "tax") tags.push({ kind: "pay", label: t("Dividends") });
  if (tk.graduated) tags.push({ kind: "done", label: t("Graduated") });
  else {
    const p = Math.round(progressOf(tk) * 100);
    // next to "Dividends" there is only room for the number; the tag's own fill says what it is
    tags.push({ kind: "curve", label: tk.kind === "tax" ? `${p}%` : t("To graduation {p}%", { p }), p });
  }
  const chart = useChartHover(tk.spark?.length ?? 0);
  return (
    <div
      className="group panel rise relative flex flex-col overflow-hidden transition duration-300 hover:-translate-y-0.5 hover:border-line-2"
      style={{ animationDelay: `${Math.min(i, 14) * 30}ms` }}
      onPointerMove={chart.onPointerMove}
      onPointerLeave={chart.onPointerLeave}
    >
      <Link to={`/token/${tk.address}`} className="absolute inset-0 z-0" aria-label={`${tk.name} (${cleanSymbol(tk.symbol)})`} />
      <div className="pointer-events-none relative flex items-start gap-2.5 px-3 pt-3">
        <span className="relative shrink-0">
          <TokenImage src={tk.image} address={tk.address} size={40} rounded="rounded-[10px]" />
        </span>
        <span className="min-w-0 flex-1 pt-0.5">
          <span translate="no" className="block truncate text-[14px] leading-tight font-semibold">
            {tk.name}
          </span>
          <span className="mt-1 flex items-center gap-1.5 text-[11px] text-muted">
            <span translate="no" className="truncate font-mono tracking-[0.04em] uppercase">
              {cleanSymbol(tk.symbol)}
            </span>
            <span className="text-subtle">·</span>
            <span className="shrink-0">{ago(tk.created_at)}</span>
          </span>
        </span>
        <span className="pointer-events-auto relative z-10 -mt-1 -mr-1 flex shrink-0 items-center text-muted">
          {links.map((l) => (
            <a key={l.label} href={l.href} target="_blank" rel="noopener noreferrer" title={l.label} aria-label={l.label} className={ICON_BTN}>
              {l.icon}
            </a>
          ))}
          <CopyAddress address={tk.address} />
          <Star address={tk.address} />
        </span>
      </div>

      <CardTags tags={tags} className="pointer-events-none relative mt-2.5 overflow-hidden px-3 [mask-image:linear-gradient(90deg,#000_80%,transparent)]" />

      <div ref={chart.ref} className="mt-2 h-[64px]">
        <CardChart tk={tk} hover={chart.hover} className="h-full" />
      </div>

      <div className="pointer-events-none relative px-3 pt-1.5 pb-3">
        <span className="flex items-center gap-1.5 text-[10.5px] whitespace-nowrap text-muted">
          {capLabel ? (
            <span className="truncate">{capLabel}</span>
          ) : (
            <>
              <span className="truncate">{t("Market cap")}</span>
              <Change value={ch} />
              <span className="text-subtle">{period("24h")}</span>
            </>
          )}
        </span>
        <span className="mt-1 flex items-end justify-between gap-2">
          <CapFigure coin={tk.mcap} symbol={capIn?.symbol} usdPer={capIn?.usd} />
          <dl className="-mb-0.5 grid shrink-0 grid-cols-[auto_auto] items-baseline gap-x-2 text-right text-[10.5px] leading-[15px]">
            <dt className="text-muted">{t("24h vol")}</dt>
            <dd className="num font-medium text-ink">{money(tk.volume24h ?? 0)}</dd>
            <dt className="text-muted">{t("Holders")}</dt>
            <dd className="num font-medium text-ink">{fmtInt(tk.holders ?? 0)}</dd>
            <dt className="text-muted">{t("Fee")}</dt>
            <dd className="num font-medium text-ink">{feeText(feeOf(tk))}</dd>
          </dl>
        </span>
      </div>
    </div>
  );
}

/**
 * A market cap as the cards show it: in dollars, rounded like a cap ($0.74, $12.5K) so it doesn't read as a price,
 * with the network's coin under it. Until the coin's dollar price is known, the coin alone.
 */
function CapFigure({ coin, symbol = NETWORK.symbol, usdPer, className }: { coin: number; symbol?: string; usdPer?: number; className?: string }) {
  const coinUsd = useCoinUsd();
  const usd = (usdPer ?? coinUsd) * coin;
  const num = (n: number) =>
    Math.abs(n) >= 1e3
      ? fmtNum(n, 2)
      : n > 0 && n < 0.01 // a cap in a dear coin (0.0042 wSPYx)
        ? String(Number(n.toPrecision(3)))
        : n.toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: n > 0 && n < 10 ? 2 : 0 });
  const inCoin = (
    <>
      {num(coin)}
      <span className="ml-1 text-[0.85em]">{symbol}</span>
    </>
  );
  return (
    <span className={cx("flex min-w-0 flex-col text-[19px]", className)}>
      <span translate="no" className="num truncate leading-none font-semibold">
        {usd > 0 ? (usd < 0.01 ? "< $0.01" : "$" + num(usd)) : inCoin}
      </span>
      {usd > 0 && (
        <span translate="no" className="num mt-1 truncate text-[10.5px] leading-none text-subtle">
          {inCoin}
        </span>
      )}
    </span>
  );
}

export type TagKind = "own" | "pair" | "curve" | "pay" | "sign" | "done" | "plain";
/** A tag on a card (styles/tags.css); `p` is how far a "curve" one is filled, 0..100; `tip` explains the tag when it is
 *  pointed at or tapped. */
export interface CardTag {
  kind: TagKind;
  label: ReactNode;
  p?: number;
  tip?: ReactNode;
}

/** The tag of a coin's pair: its logo and symbol. */
export function pairTag(tk: Pick<Token, "quote">): CardTag {
  const q = tokenQuote(tk);
  return {
    kind: "pair",
    label: (
      <>
        <QuoteIcon quote={q} />
        {q.symbol}
      </>
    ),
  };
}


/** The row of tags on a card. */
export function CardTags({ tags, className }: { tags: CardTag[]; className?: string }) {
  return (
    <div className={cx("tagrow flex", className)}>
      {tags.map((g, i) =>
        g.tip ? (
          <TipTag key={i} tag={g} />
        ) : (
          <span key={i} className="tag" data-kind={g.kind} style={g.p != null ? ({ "--p": `${g.p}%` } as CSSProperties) : undefined}>
            {g.label}
          </span>
        ),
      )}
    </div>
  );
}

const TIP_WIDTH = 230;

/** A tag with an explanation. The card cuts off what sticks out of it, so the bubble is drawn over the page: under the
 *  tag, or above it at the bottom of the window. A tap opens it too, and doesn't open the token. */
function TipTag({ tag }: { tag: CardTag }) {
  const [at, setAt] = useState<CSSProperties | null>(null);
  const id = useId();
  const box = useRef<HTMLButtonElement>(null);
  const show = () => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const left = Math.max(12, Math.min(r.left, document.documentElement.clientWidth - 12 - TIP_WIDTH));
    setAt(r.bottom + 130 > window.innerHeight ? { left, bottom: window.innerHeight - r.top + 6 } : { left, top: r.bottom + 6 });
  };
  const hide = () => setAt(null);
  const open = at !== null;
  useEffect(() => {
    if (!open) return;
    const away = (e: globalThis.PointerEvent) => !box.current?.contains(e.target as Node) && hide();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && hide();
    window.addEventListener("scroll", hide, true); // it stays where it was drawn, so it goes when the page moves
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("scroll", hide, true);
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <>
      <button
        ref={box}
        type="button"
        className="tag pointer-events-auto cursor-help"
        data-kind={tag.kind}
        aria-describedby={open ? id : undefined}
        onPointerEnter={(e) => e.pointerType === "mouse" && show()}
        onPointerLeave={(e) => e.pointerType === "mouse" && hide()}
        onFocus={show}
        onBlur={hide}
        onClick={show}
      >
        {tag.label}
      </button>
      {at &&
        createPortal(
          <span role="tooltip" id={id} className="panel pointer-events-none fixed z-50 block p-3 text-[12.5px] leading-snug shadow-[var(--shadow)]" style={{ ...at, width: TIP_WIDTH }}>
            {tag.tip}
          </span>,
          document.body,
        )}
    </>
  );
}

/** A 24h change as ▲ 12.3% or ▼ 4.0%, nothing when unknown. */
function Change({ value }: { value?: number | null }) {
  if (value == null || !isFinite(value)) return null;
  const up = value >= 0;
  return (
    <span className={cx("num shrink-0", up ? "text-bull" : "text-bear")}>
      {up ? "▲" : "▼"} {Math.abs(value).toFixed(Math.abs(value) >= 100 ? 0 : 1)}%
    </span>
  );
}

/** The card that follows a token chip on the hero: the token's image, its last day's prices, its market cap. */
export function TokenTip({ tk }: { tk: Token }) {
  const t = useT();
  const ch = tk.change24h;
  const p = progressOf(tk);
  return (
    <div className="panel frame w-[248px] overflow-hidden">
      <div className="flex items-center gap-2.5 px-3 pt-3">
        <TokenImage src={tk.image} address={tk.address} size={38} rounded="rounded-[9px]" />
        <span className="min-w-0 flex-1">
          <span translate="no" className="block truncate text-[14px] leading-tight font-semibold">
            {tk.name}
          </span>
          <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted">
            <span translate="no" className="truncate font-mono tracking-[0.04em] uppercase">
              {cleanSymbol(tk.symbol)}
            </span>
            <span className="text-subtle">·</span>
            <span className="shrink-0">{ago(tk.created_at)}</span>
          </span>
        </span>
        <span
          className={cx(
            "flex h-[20px] shrink-0 items-center rounded-full border px-1.5 text-[10px] whitespace-nowrap",
            tk.graduated ? "border-gold/35 text-gold" : "border-accent/35 text-accent",
          )}
        >
          {tk.graduated ? t("Graduated") : t("To graduation {p}%", { p: Math.round(p * 100) })}
        </span>
      </div>
      <CardChart tk={tk} className="mt-2 h-[58px]" />
      <div className="px-3 pt-2 pb-2.5">
        <span className="flex items-center gap-1.5 text-[10.5px] whitespace-nowrap text-muted">
          {t("Market cap")}
          <Change value={ch} />
          <span className="text-subtle">{period("24h")}</span>
        </span>
        <CapFigure coin={tk.mcap} className="mt-1 text-[20px]" />
        <span className="label mt-2.5 block border-t border-line pt-2 text-[9.5px] text-accent">{t("Click to open")} →</span>
      </div>
    </div>
  );
}

/** A shield with a check: the launch carries a quantum signature. */
export function ShieldIcon({ className }: { className?: string }) {
  const t = useT();
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label={t("Quantum-signed launch")}>
      <path d="M12 2.8 4.5 5.6v5.6c0 4.7 3 8.4 7.5 10 4.5-1.6 7.5-5.3 7.5-10V5.6L12 2.8Z" />
      <path d="m8.6 12 2.4 2.4 4.4-4.6" />
    </svg>
  );
}

const ICON_BTN = "grid size-6 place-items-center rounded-full transition hover:bg-panel-2 hover:text-ink";
const svg = (d: ReactNode, fill = false) => (
  <svg
    viewBox="0 0 24 24"
    className="size-[14px]"
    fill={fill ? "currentColor" : "none"}
    stroke={fill ? "none" : "currentColor"}
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    {d}
  </svg>
);
const ICON = {
  x: svg(<path d="M17.8 3h3.1l-6.8 7.7L22 21h-6.2l-4.9-6.4L5.3 21H2.2l7.2-8.3L1.8 3h6.4l4.4 5.8L17.8 3Zm-1.1 16.2h1.7L7.3 4.7H5.5l11.2 14.5Z" />, true),
  web: svg(
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z" />
    </>,
  ),
  tg: svg(
    <path d="m21 4-3.2 16.1c-.2 1-.9 1.2-1.7.8l-4.9-3.6-2.4 2.3c-.3.3-.5.5-1 .5l.4-5 9.1-8.2c.4-.4-.1-.6-.6-.2L5.4 13.8.6 12.3c-1-.3-1-1 .2-1.5L19.7 3.5c.9-.3 1.6.2 1.3 1.5Z" />,
    true,
  ),
  copy: svg(
    <>
      <rect x="8" y="8" width="12" height="12" rx="2.5" />
      <path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8" />
    </>,
  ),
  check: svg(<path d="m5 12.5 4.5 4.5L19 7.5" />),
  star: svg(<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9L12 3.5Z" />),
  starOn: svg(<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9L12 3.5Z" />, true),
};

function CopyAddress({ address }: { address: string }) {
  const t = useT();
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      title={t("Copy address")}
      aria-label={t("Copy address")}
      className={cx(ICON_BTN, done && "text-up")}
      onClick={() => {
        navigator.clipboard?.writeText(address);
        setDone(true);
        setTimeout(() => setDone(false), 1200);
      }}
    >
      {done ? ICON.check : ICON.copy}
    </button>
  );
}

function Star({ address }: { address: string }) {
  const t = useT();
  const w = useWatchlist();
  const on = w.has(address);
  const label = on ? t("Remove from watchlist") : t("Add to watchlist");
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={on}
      className={cx(ICON_BTN, on && "text-warn hover:text-warn")}
      onClick={() => w.toggle(address)}
    >
      {on ? ICON.starOn : ICON.star}
    </button>
  );
}

/** Where a card's chart is pointed at: the point's index, from the card's pointer handlers. */
export type ChartHover = number | null;
/** 15m · 4h 15m · 3d: how long ago, to the quarter-hour within a day. */
const sinceFine = (ts: number, now: number) => {
  const d = Math.max(0, now - ts);
  if (d >= 86400) return ago(ts, now);
  return duration(d < 3600 ? Math.max(1, Math.round(d / 60)) * 60 : Math.floor(d / 900) * 900);
};

/**
 * The card's chart: market cap as one green line over a soft fill and a dotted floor, edge to edge, with a dot
 * on its last point. With `hover` it marks that point (a rule, a dot) and shows its market cap, how long ago, and
 * the change since launch.
 */
function CardChart({ tk, hover = null, className }: { tk: Token; hover?: ChartHover; className?: string }) {
  const t = useT();
  const money = useMoney();
  const uid = useId();
  const id = "cc" + uid.replace(/[^a-zA-Z0-9_-]/g, "") + tk.address.slice(2, 8);
  const values = tk.spark ?? [];
  const W = 300;
  const H = 76;
  const X = W - 5; // the line ends a dot's width short of the edge, so its end dot sits on it whole
  const flat = values.length < 2;
  const v = flat ? [1, 1] : values;
  const min = Math.min(...v);
  const max = Math.max(...v);
  const span = max - min || 1;
  const pts = v.map((x, k) => [(k / (v.length - 1)) * X, flat ? H * 0.6 : H - 4 - ((x - min) / span) * (H - 12)]);
  const d = pts.map((p, k) => (k ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
  const at = !flat && hover != null ? Math.max(0, Math.min(values.length - 1, hover)) : null;
  const pos = (p: number[]) => ({ left: `${(p[0] / W) * 100}%`, top: `${(p[1] / H) * 100}%` });
  let tip: ReactNode = null;
  if (at != null) {
    const now = Date.now() / 1000;
    const life = Math.min(86400, Math.max(60, now - tk.created_at));
    const ts = now - life * (1 - at / (values.length - 1)); // the points are spread evenly over that time
    const supply = tk.total_supply || (tk.price ? tk.mcap / tk.price : 0);
    const vsLaunch = tk.initial_price ? (values[at] / tk.initial_price - 1) * 100 : null;
    // It slides along with the point and so never leaves the card, on the side of the chart the point isn't on.
    const f = pts[at][0] / W;
    tip = (
      <span
        className={cx(
          "absolute z-10 rounded-[8px] bg-ink px-2 py-1 whitespace-nowrap text-bg shadow-[0_6px_18px_-8px_rgba(0,0,0,0.6)]",
          pts[at][1] < H / 2 ? "bottom-0.5" : "top-0.5",
        )}
        style={{ left: `calc(6px + (100% - 12px) * ${f})`, transform: `translateX(${-f * 100}%)` }}
      >
        <span className="num block text-[12px] leading-tight font-semibold">{money(values[at] * supply)}</span>
        <span className="block text-[10.5px] leading-tight opacity-60">
          {now - ts < 450 ? t("now") : t("{t} ago", { t: sinceFine(ts, now) })}
          {vsLaunch != null && isFinite(vsLaunch) && (
            <>
              {" · "}
              {t("{p} vs launch", { p: `${vsLaunch >= 0 ? "+" : "−"}${pct(Math.abs(vsLaunch))}%` })}
            </>
          )}
        </span>
      </span>
    );
  }
  const dot = at != null ? pts[at] : pts[pts.length - 1];
  return (
    <div className={cx("pointer-events-none relative text-[var(--spark)]", className)}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 size-full" aria-hidden>
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="currentColor" stopOpacity={flat ? 0.05 : 0.18} />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={`${d} L${X} ${H} L0 ${H} Z`} fill={`url(#${id})`} />
        <line x1="0" x2={W} y1={H - 0.5} y2={H - 0.5} stroke="var(--ink)" strokeOpacity="0.4" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
        <path
          d={d}
          fill="none"
          stroke="currentColor"
          strokeOpacity={flat ? 0.35 : 1}
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
          strokeLinejoin="round"
        />
      </svg>
      {at != null && <span className="absolute inset-y-0 w-px -translate-x-1/2 bg-ink/45" style={{ left: pos(pts[at]).left }} />}
      {!flat && (
        <span
          className={cx(
            "absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-current",
            at != null ? "size-[9px] border-2 border-panel" : "size-[6px] shadow-[0_0_8px_currentColor]",
          )}
          style={pos(dot)}
        />
      )}
      {tip}
    </div>
  );
}

/** Pointer handlers for a card whose chart sits under its link: the chart reads the pointer, clicks still open the token. */
function useChartHover(points: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<ChartHover>(null);
  const move = (e: PointerEvent<HTMLElement>) => {
    const el = ref.current;
    if (!el || points < 2) return;
    const r = el.getBoundingClientRect();
    if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) return setHover(null);
    // the line spans the chart less its end inset (see CardChart)
    const f = Math.min(1, (e.clientX - r.left) / (r.width * (295 / 300)));
    setHover(Math.round(f * (points - 1)));
  };
  return { ref, hover, onPointerMove: move, onPointerLeave: () => setHover(null) };
}

/** 4,383 · 12.6M: whole numbers up to ten thousand, compact above. */
const pct = (v: number) =>
  v >= 10_000
    ? new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v)
    : v.toLocaleString("en-US", { maximumFractionDigits: v >= 100 ? 0 : 1 });

/** A table row. Columns: rank, token, price, 24h, mcap, volume, holders, curve. */
export function TokenRow({ tk, rank }: { tk: Token; rank?: number }) {
  const t = useT();
  const money = useMoney();
  return (
    <Link
      to={`/token/${tk.address}`}
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-t border-line px-2 py-2.5 transition-colors hover:bg-panel-2 md:grid-cols-[28px_minmax(0,2.2fr)_1fr_.7fr_1fr_1fr_.7fr_130px] md:gap-4"
    >
      <span className="num hidden text-[12px] text-subtle md:block">{rank}</span>
      <span className="flex min-w-0 items-center gap-3">
        <TokenImage src={tk.image} address={tk.address} size={38} />
        <span className="min-w-0">
          <span className="flex items-center gap-2">
            <span translate="no" className="truncate text-[14px] font-semibold">
              {cleanSymbol(tk.symbol)}
            </span>
            {tk.graduated ? <i title={t("Graduated")} className="size-[7px] shrink-0 bg-gold" /> : null}
            {tk.kind === "tax" ? <span className="rounded-[4px] bg-accent-soft px-1 text-[10px] font-medium text-accent">{t("Dividends")}</span> : null}
          </span>
          <span className="block truncate text-[12px] text-muted">{tk.name}</span>
        </span>
      </span>
      <span className="num hidden text-[13px] md:block">{fmtPrice(tk.price)}</span>
      <Delta value={tk.change24h} className="hidden text-[12.5px] md:block" />
      <span className="num text-right text-[13px] md:text-left">{money(tk.mcap)}</span>
      <span className="num hidden text-[13px] text-muted md:block">{money(tk.volume24h ?? 0)}</span>
      <span className="num hidden text-[13px] text-muted md:block">{fmtNum(tk.holders ?? 0, 1)}</span>
      <CurveProgress value={progressOf(tk)} cells={14} className="max-md:hidden" showLabel />
    </Link>
  );
}

export function TokenRowHead() {
  const t = useT();
  const h = "label text-[10px]";
  return (
    <div className="hidden grid-cols-[28px_minmax(0,2.2fr)_1fr_.7fr_1fr_1fr_.7fr_130px] gap-4 px-2 pb-2 md:grid">
      <span className={h}>#</span>
      <span className={h}>{t("Token")}</span>
      <span className={h}>{t("Price")}</span>
      <span className={h}>{period("24h")}</span>
      <span className={h}>{t("Mcap")}</span>
      <span className={h}>{t("Vol 24h")}</span>
      <span className={h}>{t("Holders")}</span>
      <span className={h}>{t("To graduation")}</span>
    </div>
  );
}

/** One line of the live tape: "Buy $12.40 $SYM · 12s". */
export function TradeLine({ tr, compact }: { tr: Trade; compact?: boolean }) {
  const t = useT();
  const money = useMoney();
  return (
    <Link to={`/token/${tr.token}`} className={cx("flex min-w-0 items-center gap-2 text-[12.5px] transition hover:text-ink", compact ? "py-1" : "py-1.5")}>
      <TokenImage src={tr.image} address={tr.token} size={20} rounded="rounded-[5px]" />
      <span className={cx("text-[11.5px] font-semibold", tr.is_buy ? "text-up" : "text-down")}>{tr.is_buy ? t("Buy") : t("Sell")}</span>
      <span className="num font-medium text-ink">{money(tr.eth)}</span>
      <span translate="no" className="truncate text-muted">
        ${cleanSymbol(tr.symbol)}
      </span>
      <span className="num ml-auto shrink-0 text-[11px] text-subtle">{ago(tr.ts)}</span>
    </Link>
  );
}

/** A horizontal marquee of recent trades. */
export function TradeTape({ trades }: { trades: Trade[] }) {
  const t = useT();
  const money = useMoney();
  if (!trades.length) return <div className="h-px bg-line" />;
  const row = (dup: boolean) =>
    trades.map((tr) => (
      <Link
        key={(dup ? "d" : "") + tr.id}
        to={`/token/${tr.token}`}
        tabIndex={dup ? -1 : undefined}
        aria-hidden={dup || undefined}
        className="flex shrink-0 items-center gap-2 text-[12.5px] text-muted transition hover:text-ink"
      >
        <TokenImage src={tr.image} address={tr.token} size={18} rounded="rounded-[4px]" />
        <span className={cx("text-[11.5px] font-semibold", tr.is_buy ? "text-up" : "text-down")}>
          {tr.is_buy ? t("Buy") : t("Sell")}
        </span>
        <span className="num text-ink">{money(tr.eth)}</span>
        <span translate="no">${cleanSymbol(tr.symbol)}</span>
        <i className="size-[5px] bg-line-2" />
      </Link>
    ));
  return (
    <div className="group overflow-hidden border-y border-line bg-bg-2 py-2.5">
      <div className="flex w-max animate-[tape_60s_linear_infinite] gap-8 pr-8 group-hover:[animation-play-state:paused]">
        {row(false)}
        {row(true)}
      </div>
    </div>
  );
}
