import {
  CandlestickSeries,
  ColorType,
  createChart,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  TickMarkType,
  type IChartApi,
  type ISeriesApi,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router";
import { useAccount } from "@/lib/chain/wallet";
import { CallerAvatar, CallerLink, callerName, CallerTag, OutsideFigures, OutsideText, SOURCE_COLOR, SOURCE_NAME, sourceCredit, SourceIcon, useSince } from "@/components/outside";
import { cleanSymbol } from "@/components/token";
import { Avatar, cx, Skeleton, Tabs } from "@/components/ui";
import { useClickOutside } from "@/components/wallet";
import { BRAND } from "@/config/brand";
import { explorerUrl, NETWORK } from "@/config/network";
import { thumb, useBurns, useCoinUsd, useFeeClaims, useMoney, useOutsideCalls, useProfile, useTokenCalls, useTokenCandles, useTokenTrades } from "@/lib/api";
import { dateTime, fmtPct, fmtPrice, fmtUsd, fullDateTime, period, shortAddr, tradesText } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { cssVar } from "@/lib/theme";
import type { Call, Candle, FeeClaim, OutsideCall, Profile } from "@/lib/types";
import { CANDLE_CAP, CANDLE_PAGE, fetchOlderCandles, useTraderTrades } from "./api";
import { CHART_MAX_H, CHART_MIN_H, chartDefaultHeight, chartHeight, compact, initials, num, pctStr, shareStr, signedWith, toneOf } from "./lib";
import { callShareText, ShareDialog, tokenUrl } from "./Share";
import { openTrader } from "./TraderSheet";
import type { TokenFull } from "./types";
import { MarksPrimitive, type ChartMark } from "./marks";
import { Ago, Switch } from "./ui";

// The token's chart (lightweight-charts v5): candles or a line, in price or market cap, in USD when the OKB price is
// known. Marks for the dev's trades, your trades, calls (ours, pump.fun's and GMGN's), burns and fee claims sit on the
// candles (./marks); hover one for details, click it to open the trader or the transaction.

const INTERVALS = [
  { value: "1", label: "1s" },
  { value: "10", label: "10s" },
  { value: "30", label: "30s" },
  { value: "60", label: "1m" },
  { value: "300", label: "5m" },
  { value: "900", label: "15m" },
  { value: "3600", label: "1h" },
  { value: "14400", label: "4h" },
  { value: "86400", label: "1d" },
] as const;
type Interval = (typeof INTERVALS)[number]["value"];
type Mode = "candles" | "line";
const FLAG_KEYS = ["devTrades", "myTrades", "calls", "pumpCalls", "gmgnCalls", "burns", "feeClaims", "mcapAxis"] as const;
type FlagKey = (typeof FLAG_KEYS)[number];
type Flags = Record<FlagKey, boolean>;
const ALL_ON: Flags = { devTrades: true, myTrades: true, calls: true, pumpCalls: true, gmgnCalls: true, burns: true, feeClaims: true, mcapAxis: true };
const FLAG_OF = { pump: "pumpCalls", gmgn: "gmgnCalls" } as const;
/** Calls from other sites one candle shows one by one; more of them end in a "+N" disc. */
const COLUMN = 4;

/** Seconds a candle covers at first: finer for a token that has only just launched. */
const firstInterval = (createdAt: number): Interval => {
  const age = Date.now() / 1000 - createdAt;
  return age < 3600 ? "10" : age < 12 * 3600 ? "60" : "300";
};

/** Burns that fall in one candle. */
interface BurnSum {
  time: number;
  tokens: number;
  n: number;
  tx: string;
}

type Meta =
  | { kind: "dev"; buy: boolean; eth: number; tokens: number; n: number }
  | { kind: "me" }
  | { kind: "call"; c: Call }
  | { kind: "out"; c: OutsideCall }
  | { kind: "more"; list: OutsideCall[] }
  | { kind: "burn"; b: BurnSum }
  | { kind: "fee"; f: FeeClaim; profile: Profile | null };
type Mark = ChartMark & { meta?: Meta };

/** A call made here (white), a fee claim (gold), a burn. */
const CALL = "#f8f9f8";
const FEE = "#ffd23f";
const BURN = "#f97316";
const avatarOf = (p?: Profile | null) => thumb(p?.avatar || "", 64) || undefined;

const palette = () => ({
  up: cssVar("--up"),
  bull: cssVar("--bull") || "#2ecc71",
  bear: cssVar("--bear") || "#ff5a4e",
  panel: cssVar("--panel"),
  ink: cssVar("--ink"),
  muted: cssVar("--muted"),
  subtle: cssVar("--subtle"),
  line: cssVar("--line"),
  line2: cssVar("--line-2"),
  panel2: cssVar("--panel-2"),
  accent: cssVar("--accent"),
  gold: cssVar("--gold"),
  warn: cssVar("--warn"),
  font: cssVar("--font-mono") || "monospace",
});
type Palette = ReturnType<typeof palette>;

/** #rrggbb with an alpha, for the volume bars. */
function alpha(c: string, a: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(c.trim());
  if (!m) return c;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/** The first candle opens at the launch price, at launch time, so a token's start is visible. */
function withOpening(bars: Candle[], interval: number, open?: { time: number; price: number }): Candle[] {
  if (!open || !(open.price > 0) || !(open.time > 0)) return bars;
  const at = Math.floor(open.time / interval) * interval;
  const seed: Candle = { time: at, open: open.price, high: open.price, low: open.price, close: open.price, volume: 0 };
  const first = bars[0];
  if (!first) return [seed];
  if (first.time < at) return bars;
  const patched =
    first.open === open.price ? first : { ...first, open: open.price, high: Math.max(first.high, open.price), low: Math.min(first.low, open.price) };
  if (first.time === at) return patched === first ? bars : [patched, ...bars.slice(1)];
  return [seed, patched, ...bars.slice(1)];
}

/** The time of the bar a moment falls in, or null when it is before the loaded history. */
function snap(bars: { time: number }[], ts: number): number | null {
  let lo = 0;
  let hi = bars.length - 1;
  let found: number | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time <= ts) {
      found = bars[mid].time;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** The time axis in the viewer's own time, like the legend. */
function tickLabel(time: Time, type: TickMarkType): string {
  const d = new Date((time as number) * 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  if (type === TickMarkType.Year) return String(d.getFullYear());
  if (type === TickMarkType.Month) return d.toLocaleString(document.documentElement.lang || undefined, { month: "short" });
  if (type === TickMarkType.DayOfMonth) return d.toLocaleString(document.documentElement.lang || undefined, { day: "numeric", month: "short" });
  return `${two(d.getHours())}:${two(d.getMinutes())}${type === TickMarkType.TimeWithSeconds ? `:${two(d.getSeconds())}` : ""}`;
}

export function TokenChart({ tk }: { tk: TokenFull }) {
  const [interval, setInterval] = useState<Interval>(() => firstInterval(tk.created_at));
  const [mode, setMode] = useState<Mode>("candles");
  const [flags, setFlags] = useState<Flags>(ALL_ON);
  return (
    <ChartView
      key={tk.address.toLowerCase()}
      tk={tk}
      interval={interval}
      setInterval={setInterval}
      mode={mode}
      setMode={setMode}
      flags={flags}
      setFlags={setFlags}
    />
  );
}

function ChartView({
  tk,
  interval: iv,
  setInterval,
  mode,
  setMode,
  flags,
  setFlags,
}: {
  tk: TokenFull;
  interval: Interval;
  setInterval: (v: Interval) => void;
  mode: Mode;
  setMode: (m: Mode) => void;
  flags: Flags;
  setFlags: (f: (old: Flags) => Flags) => void;
}) {
  const t = useT();
  const money = useMoney();
  const navigate = useNavigate();
  const { address: me } = useAccount();
  const coinUsd = useCoinUsd();
  const a = tk.address.toLowerCase();
  const interval = Number(iv);
  const sym = cleanSymbol(tk.symbol);
  const creator = (tk.creator || "").toLowerCase();
  const mine = (me ?? "").toLowerCase();

  // ---- data
  const base = useTokenCandles(a, interval);
  const hourly = useTokenCandles(a, 3600);
  const trades = useTokenTrades(a, 100).data;
  const devTrades = useTraderTrades(a, creator || undefined, flags.devTrades).data;
  const myTrades = useTraderTrades(a, mine || undefined, flags.myTrades).data;
  const calls = useTokenCalls(a).data;
  const outside = useOutsideCalls(a).data;
  const sources = useMemo(() => outside?.sources ?? [], [outside]);
  // a dividend token pays its creator as people trade: there are no claims to mark
  const fees = useFeeClaims(a, tk.kind !== "tax").data;
  const feeWallet = fees?.claims[0]?.to ?? "";
  const feeProfile = useProfile(feeWallet || undefined).data ?? null;
  const burns = useBurns(a, tk.burned > 0).data;

  // ---- older history, fetched as you scroll left
  const key = `${a}:${interval}`;
  const [older, setOlder] = useState<{ key: string; bars: Candle[]; end: boolean }>({ key: "", bars: [], end: false });
  const bars = useMemo(() => {
    // while the candles are on their way there is nothing to show: a lone opening candle would settle the view on the start
    const list = base.data;
    if (!list) return [];
    const prev = older.key === key ? older.bars : [];
    const first = list[0]?.time ?? Infinity;
    const merged = [...prev.filter((b) => b.time < first), ...list].filter((b, i, arr) => i === 0 || b.time > arr[i - 1].time);
    const complete = older.key === key ? older.end : list.length < CANDLE_PAGE;
    return complete ? withOpening(merged, interval, { time: tk.created_at, price: tk.initial_price || tk.price }) : merged;
  }, [base.data, older, key, interval, tk.created_at, tk.initial_price, tk.price]);
  const loading = useRef(false);
  const loadOlder = useRef(() => {});
  loadOlder.current = () => {
    if (loading.current || !bars.length || !base.data) return;
    const st = older.key === key ? older : { bars: [], end: false };
    if (st.end || (!st.bars.length && base.data.length < CANDLE_PAGE) || bars.length >= CANDLE_CAP) return;
    loading.current = true;
    const k = key;
    fetchOlderCandles(a, interval, bars[0].time)
      .then((list) =>
        setOlder((p) => {
          const prev = p.key === k ? p.bars : [];
          const first = prev[0]?.time ?? Infinity;
          return { key: k, bars: [...list.filter((b) => b.time < first), ...prev], end: list.length < CANDLE_PAGE };
        }),
      )
      .catch(() => {})
      .finally(() => {
        loading.current = false;
      });
  };

  // ---- units
  const per = coinUsd > 0 ? coinUsd : 1;
  const mult = (flags.mcapAxis ? tk.total_supply : 1) * per;
  const unit = coinUsd > 0 ? "USD" : NETWORK.symbol;
  const pre = coinUsd > 0 ? "$" : "";
  const fmtAxis = (v: number) => (v < 0 ? "" : pre + (Math.abs(v) >= 1000 ? compact(v) : fmtPrice(v)));
  const fmtRef = useRef(fmtAxis);
  fmtRef.current = fmtAxis;

  const scaled = useMemo(
    () =>
      (bars.length > CANDLE_CAP ? bars.slice(-CANDLE_CAP) : bars).map((b) => ({
        time: b.time,
        open: b.open * mult,
        high: b.high * mult,
        low: b.low * mult,
        close: b.close * mult,
        volume: b.volume ?? 0,
      })),
    [bars, mult],
  );
  const top = scaled.reduce((m, b) => (b.high > m ? b.high : m), 0);
  // No finer than 1e-16: the chart library throws on steps below that, and the whole page goes with it.
  const minMove = top > 0 ? Math.max(1e-16, 10 ** (Math.floor(Math.log10(top)) - 6)) : 1e-8;
  const ath = useMemo(() => {
    let m = 0;
    for (const b of bars) if (b.high > m) m = b.high;
    for (const b of hourly.data ?? []) if (b.high > m) m = b.high;
    return m * mult;
  }, [bars, hourly.data, mult]);

  const pal = useMemo<Palette>(palette, []);

  // ---- marks
  const myProfile = useProfile(mine || undefined).data ?? null;
  const marks = useMemo<Mark[]>(() => {
    const out: Mark[] = [];
    const step = Math.max(1, interval);
    const side = (buy: boolean) => ({ above: !buy, tone: buy ? pal.bull : pal.bear, badge: buy ? ("up" as const) : ("down" as const) });
    if (flags.burns) {
      const sums = new Map<number, BurnSum>();
      for (const b of burns ?? []) {
        const at = Math.floor(b.ts / step) * step;
        const s = sums.get(at);
        if (s) {
          s.tokens += b.amount;
          s.n += 1;
        } else sums.set(at, { time: at, tokens: b.amount, n: 1, tx: b.tx_hash });
      }
      for (const b of sums.values())
        out.push({ time: b.time, above: false, look: "burn", tone: BURN, tag: "🔥", id: `burn:${b.time}`, meta: { kind: "burn", b } });
    }
    if (flags.devTrades && creator) {
      const seen = new Set<string>();
      const sums = new Map<string, { buy: boolean; ts: number; eth: number; tokens: number; n: number }>();
      for (const x of [...(devTrades ?? []), ...(trades ?? []).filter((x) => x.trader.toLowerCase() === creator)]) {
        const k = `${x.tx_hash.toLowerCase()}:${x.is_buy ? 1 : 0}`;
        if (seen.has(k)) continue;
        seen.add(k);
        const g = `${x.is_buy ? 1 : 0}:${Math.floor(x.ts / step)}`;
        const s = sums.get(g);
        if (s) {
          s.eth += x.eth;
          s.tokens += x.amount;
          s.n += 1;
        } else sums.set(g, { buy: !!x.is_buy, ts: x.ts, eth: x.eth, tokens: x.amount, n: 1 });
      }
      for (const [g, s] of sums)
        out.push({
          time: s.ts,
          ...side(s.buy),
          look: "dev",
          tag: "DEV",
          id: `dev:${g}`,
          meta: { kind: "dev", buy: s.buy, eth: s.eth, tokens: s.tokens, n: s.n },
        });
    }
    if (flags.myTrades && mine && mine !== (flags.devTrades ? creator : "")) {
      const seen = new Set<string>();
      for (const x of [...(myTrades ?? []), ...(trades ?? []).filter((x) => x.trader.toLowerCase() === mine)]) {
        const k = `${x.tx_hash.toLowerCase()}:${x.is_buy ? 1 : 0}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ time: x.ts, ...side(!!x.is_buy), look: "avatar", tag: "Y", img: avatarOf(myProfile), id: `me:${k}`, meta: { kind: "me" } });
      }
    }
    if (flags.calls) {
      const now = Date.now() / 1000;
      for (const c of (calls ?? []).filter((c) => c.on_chart))
        out.push({
          time: c.created_at,
          above: true,
          look: "avatar",
          tone: CALL,
          badge: "call",
          tag: initials(c.address, c.profile),
          img: avatarOf(c.profile),
          live: now - c.created_at < 900,
          id: `call:${c.id}`,
          meta: { kind: "call", c },
        });
    }
    if (flags.feeClaims)
      for (const f of fees?.claims ?? []) {
        const profile = f.to === feeWallet ? feeProfile : null;
        out.push({
          time: f.ts,
          above: true,
          look: "avatar",
          tone: FEE,
          badge: "fee",
          tag: initials(f.to, profile),
          img: avatarOf(profile),
          id: `fee:${f.tx_hash}`,
          meta: { kind: "fee", f, profile },
        });
      }
    return out;
  }, [interval, flags, burns, creator, devTrades, trades, mine, myTrades, myProfile, calls, fees, feeWallet, feeProfile, pal]);

  // each mark sits on the candle its moment falls in; calls from other sites that share a candle make one column
  const { onBars, metaById } = useMemo(() => {
    const list: ChartMark[] = [];
    const meta = new Map<string, Meta>();
    const add = (m: Mark, time: number) => {
      list.push({ ...m, time });
      if (m.id && m.meta) meta.set(m.id, m.meta);
    };
    for (const m of marks) {
      const at = snap(scaled, m.time);
      if (at !== null) add(m, at);
    }
    const columns = new Map<number, OutsideCall[]>();
    for (const c of outside?.calls ?? []) {
      const at = flags[FLAG_OF[c.source]] ? snap(scaled, c.ts) : null;
      if (at !== null) columns.set(at, [...(columns.get(at) ?? []), c]);
    }
    const now = Date.now() / 1000;
    for (const [at, column] of columns) {
      // the oldest of a candle sits lowest, as they came
      const byTime = [...column].reverse();
      const shown = byTime.length > COLUMN ? byTime.slice(0, COLUMN - 1) : byTime;
      for (const c of shown)
        add(
          {
            time: at,
            above: true,
            look: "avatar",
            thin: true,
            tone: SOURCE_COLOR[c.source],
            badge: c.source,
            tag: (c.name.replace("@", "") || c.wallet.slice(2) || "?").slice(0, 2).toUpperCase(),
            img: c.avatar || undefined,
            live: now - c.ts < 900,
            id: `out:${c.id}`,
            meta: { kind: "out", c },
          },
          at,
        );
      const rest = byTime.slice(shown.length);
      if (rest.length) add({ time: at, above: true, look: "more", tone: CALL, tag: `+${rest.length}`, id: `more:${at}`, meta: { kind: "more", list: rest } }, at);
    }
    return { onBars: list, metaById: meta };
  }, [marks, scaled, outside, flags]);

  // ---- the chart
  const box = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const series = useRef<{
    candle: ISeriesApi<"Candlestick">;
    line: ISeriesApi<"Line">;
    vol: ISeriesApi<"Histogram">;
    mkCandle: MarksPrimitive;
    mkLine: MarksPrimitive;
  } | null>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  /** The time of the candle under the pointer. */
  const [legend, setLegend] = useState<number | null>(null);
  const [manual, setManual] = useState(false);
  const [card, setCard] = useState<{ id: string; meta: Meta; x: number; y: number } | null>(null);
  const cardRef = useRef(card);
  cardRef.current = card;
  const inCard = useRef(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const metaRef = useRef(metaById);
  metaRef.current = metaById;

  const onMarkerHover = useRef((_id: string | undefined, _pt: { x: number; y: number } | undefined) => {});
  onMarkerHover.current = (id, pt) => {
    const meta = id ? metaRef.current.get(id) : undefined;
    const s = series.current;
    if (s) (modeRef.current === "candles" ? s.mkCandle : s.mkLine).setHover(meta ? id! : null);
    if (id && meta && pt && meta.kind !== "me") {
      clearTimeout(hideTimer.current);
      if (cardRef.current?.id !== id) setCard({ id, meta, x: pt.x, y: pt.y });
      return;
    }
    if (!cardRef.current) return;
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => !inCard.current && setCard(null), 260);
  };
  const onMarkerClick = useRef((_m: Meta) => {});
  onMarkerClick.current = (m) => {
    const open = (url: string) => window.open(url, "_blank", "noopener,noreferrer");
    if (m.kind === "burn") return m.b.tx && open(explorerUrl.tx(m.b.tx));
    if (m.kind === "fee") return navigate(`/token/${a}/fees`);
    if (m.kind === "dev") return openTrader(creator, tk.creator_profile);
    if (m.kind === "me") return mine && openTrader(mine);
    if (m.kind === "call") return openTrader(m.c.address, m.c.profile);
    if (m.kind === "out" && m.c.wallet) return openTrader(m.c.wallet);
  };

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const p = palette();
    const fmt = { type: "custom" as const, formatter: (v: number) => fmtRef.current(v), minMove: 1e-8 };
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: p.muted, fontFamily: p.font, fontSize: 11 },
      grid: { vertLines: { color: p.line }, horzLines: { color: p.line } },
      rightPriceScale: { borderColor: p.line, scaleMargins: { top: 0.16, bottom: 0.2 } },
      timeScale: { borderColor: p.line, timeVisible: true, secondsVisible: true, rightOffset: 4, barSpacing: 8, tickMarkFormatter: tickLabel },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: p.line2, labelBackgroundColor: p.panel2 },
        horzLine: { color: p.line2, labelBackgroundColor: p.panel2 },
      },
      localization: { priceFormatter: (v: number) => fmtRef.current(v), timeFormatter: (x: Time) => fullDateTime(x as number) },
    });
    const candle = chart.addSeries(CandlestickSeries, {
      upColor: p.bull,
      downColor: p.bear,
      wickUpColor: p.bull,
      wickDownColor: p.bear,
      borderVisible: false,
      priceFormat: fmt,
      priceLineColor: p.subtle,
    });
    const line = chart.addSeries(LineSeries, { color: p.accent, lineWidth: 2, priceFormat: fmt, priceLineColor: p.subtle });
    const vol = chart.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
    chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
    const mkCandle = new MarksPrimitive();
    const mkLine = new MarksPrimitive();
    candle.attachPrimitive(mkCandle);
    line.attachPrimitive(mkLine);
    series.current = { candle, line, vol, mkCandle, mkLine };
    chartRef.current = chart;

    chart.subscribeCrosshairMove((param) => {
      const id = (param.hoveredInfo?.objectId ?? param.hoveredObjectId) as string | undefined;
      onMarkerHover.current(typeof id === "string" ? id : undefined, param.point);
      setLegend(param.time && param.point ? (param.time as number) : null);
    });
    chart.subscribeClick((param) => {
      const id = (param.hoveredInfo?.objectId ?? param.hoveredObjectId) as string | undefined;
      const meta = typeof id === "string" ? metaRef.current.get(id) : undefined;
      if (meta) onMarkerClick.current(meta);
    });
    chart.timeScale().subscribeVisibleLogicalRangeChange((r) => {
      if (r && r.from < 10) loadOlder.current();
    });
    const checkScale = () => setTimeout(() => chartRef.current === chart && setManual(!chart.priceScale("right").options().autoScale), 0);
    el.addEventListener("pointerup", checkScale);
    el.addEventListener("wheel", checkScale, { passive: true });
    return () => {
      el.removeEventListener("pointerup", checkScale);
      el.removeEventListener("wheel", checkScale);
      series.current = null;
      chartRef.current = null;
      // the marks still wait for pictures, and a redraw asked of a removed chart throws
      candle.detachPrimitive(mkCandle);
      line.detachPrimitive(mkLine);
      chart.remove();
    };
  }, []);

  // Price format follows the size of the numbers.
  useEffect(() => {
    const s = series.current;
    if (!s) return;
    const fmt = { type: "custom" as const, formatter: (v: number) => fmtRef.current(v), minMove };
    s.candle.applyOptions({ priceFormat: fmt });
    s.line.applyOptions({ priceFormat: fmt });
  }, [minMove, unit]);

  useEffect(() => {
    chartRef.current?.applyOptions({ timeScale: { secondsVisible: interval < 60 } });
  }, [interval]);

  // Data. A new interval resets the view; older bars prepended keep it where it was.
  const last = useRef<{ interval: number; mult: number; first?: number }>({ interval: 0, mult: 0 });
  useEffect(() => {
    const chart = chartRef.current;
    const s = series.current;
    if (!chart || !s) return;
    const ts = chart.timeScale();
    const range = ts.getVisibleLogicalRange();
    const prevFirst = last.current.first;
    const fresh = last.current.interval !== interval || prevFirst === undefined;
    const rescale = last.current.mult !== mult;
    const time = (x: number) => x as UTCTimestamp;
    s.candle.setData(mode === "candles" ? scaled.map((b) => ({ time: time(b.time), open: b.open, high: b.high, low: b.low, close: b.close })) : []);
    s.line.setData(mode === "line" ? scaled.map((b) => ({ time: time(b.time), value: b.close })) : []);
    const vu = alpha(pal.bull, 0.35);
    const vd = alpha(pal.bear, 0.35);
    s.vol.setData(scaled.map((b) => ({ time: time(b.time), value: b.volume, color: b.close >= b.open ? vu : vd })));
    if (!scaled.length) return;
    if (fresh || rescale) {
      chart.priceScale("right").applyOptions({ autoScale: true });
      setManual(false);
    }
    if (fresh) {
      const n = scaled.length;
      const span = Math.min(150, Math.max(n, 40));
      ts.setVisibleLogicalRange({ from: n - span, to: n + 3 });
    } else if (range && prevFirst !== undefined && scaled[0].time < prevFirst) {
      const added = scaled.findIndex((b) => b.time >= prevFirst);
      if (added > 0) ts.setVisibleLogicalRange({ from: range.from + added, to: range.to + added });
    }
    last.current = { interval, mult, first: scaled[0].time };
  }, [scaled, mode, interval, mult, pal]);

  useEffect(() => {
    const s = series.current;
    if (!s) return;
    const colors = { bg: pal.panel || "#000000", ink: pal.ink, font: pal.font };
    s.mkCandle.set(mode === "candles" ? onBars : [], scaled, false, colors);
    s.mkLine.set(mode === "line" ? onBars : [], scaled, true, colors);
  }, [onBars, scaled, mode, pal]);

  useEffect(() => {
    const s = series.current;
    if (!s || !(ath > 0) || !scaled.length) return;
    const target = mode === "candles" ? s.candle : s.line;
    const pl = target.createPriceLine({ price: ath, color: pal.up, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "ATH" });
    // leaving the page, the chart has gone first: touching it again would ask it for a redraw
    return () => {
      if (series.current === s) target.removePriceLine(pl);
    };
  }, [ath, mode, pal, scaled.length]);

  // ---- resizing by dragging the handle under the chart
  const [height, setHeight] = useState(() => chartHeight.get());
  const drag = useRef<{ y: number; h: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  // ---- indicators menu
  const [menu, setMenu] = useState(false);
  const menuRef = useClickOutside(menu, () => setMenu(false));
  // its right edge under the button's, moved as far as it takes to stay in the window: the button wraps to the left in
  // a narrow one
  const [menuX, setMenuX] = useState(0);
  useLayoutEffect(() => {
    if (!menu) return;
    const place = () => {
      const b = menuRef.current?.getBoundingClientRect();
      if (!b) return;
      const wide = document.documentElement.clientWidth;
      const w = Math.min(300, wide - 40);
      setMenuX(Math.max(12, Math.min(b.right - w, wide - 12 - w)) - b.left);
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [menu, menuRef]);
  const [bump, setBump] = useState(false);
  const toggle = (k: FlagKey) => setFlags((f) => ({ ...f, [k]: !f[k] }));
  // a source without a key does not exist here; a dividend token's creator never claims
  const keys = FLAG_KEYS.filter((k) => (k === "pumpCalls" ? sources.includes("pump") : k === "gmgnCalls" ? sources.includes("gmgn") : k === "feeClaims" ? tk.kind !== "tax" : true));
  const markKeys = keys.filter((k) => k !== "mcapAxis");
  const onCount = keys.filter((k) => flags[k]).length;
  const allMarks = markKeys.every((k) => flags[k]);
  const flagInfo: Record<FlagKey, { label: string; hint: string }> = {
    devTrades: { label: t("Dev trades"), hint: t("DEV discs on the creator's buys (green, below) and sells (red, above)") },
    myTrades: { label: t("Your trades"), hint: t("Your avatar on your own buys and sells") },
    calls: { label: t("Calls"), hint: t("The caller's avatar with a megaphone where a call was posted; hover to read it") },
    pumpCalls: { label: t("{site} calls", { site: SOURCE_NAME.pump }), hint: t("Callouts of this token on {site}, over the candle they were made in", { site: SOURCE_NAME.pump }) },
    gmgnCalls: { label: t("{site} calls", { site: SOURCE_NAME.gmgn }), hint: t("Callouts of this token on {site}, over the candle they were made in", { site: SOURCE_NAME.gmgn }) },
    burns: { label: t("Burns"), hint: t("A flame on candles where tokens were burned") },
    feeClaims: { label: t("Fee claims"), hint: t("A $ mark where creator fees were claimed") },
    mcapAxis: { label: t("Market cap axis"), hint: t("The chart in market cap instead of price") },
  };

  const [share, setShare] = useState<{ title: string; text: string } | null>(null);
  /** The candle under the pointer, else the last one. */
  const now = useMemo(() => (legend === null ? undefined : scaled.find((b) => b.time === legend)) ?? scaled[scaled.length - 1], [scaled, legend]);
  /** What it did from its open to its close, in percent. */
  const move = now && now.open > 0 ? Math.round((now.close / now.open - 1) * 1000) / 10 : 0;
  const err = base.isError && !base.data;
  const empty = !base.isLoading && !err && !scaled.length;

  return (
    <div className="panel frame">
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-line px-3 py-2.5 sm:px-4">
        <div className="flex items-center gap-2">
          <span className="label text-[10px]">
            {flags.mcapAxis ? t("Market cap") : t("Price")} · {unit}
          </span>
          <button
            type="button"
            onClick={() => {
              toggle("mcapAxis");
              setBump(true);
              setTimeout(() => setBump(false), 500);
            }}
            title={flags.mcapAxis ? t("Switch to price") : t("Switch to market cap")}
            className={cx(
              "rounded-[6px] border px-2 py-[2px] font-mono text-[10.5px] tracking-[0.1em] uppercase transition-all duration-200",
              bump ? "scale-110" : "scale-100",
              flags.mcapAxis ? "border-accent bg-accent-soft text-accent" : "border-line-2 text-ink hover:border-ink",
            )}
          >
            {flags.mcapAxis ? t("Mcap") : t("Price")}
          </button>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenu((o) => !o)}
              aria-expanded={menu}
              className={cx(
                "flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12.5px] font-medium transition",
                menu ? "border-accent/40 bg-accent-soft text-accent" : "border-line bg-panel-2 text-ink hover:border-line-2",
              )}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
                <path d="M3 17l5-6 4 4 5-8 4 5" />
              </svg>
              {t("Indicators")}
              <span className={cx("rounded-[4px] px-1 text-[10px]", menu ? "bg-accent/20" : "bg-line-2 text-ink")}>{onCount}</span>
            </button>
            {menu && (
              <div
                style={{ left: menuX }}
                className="panel rise absolute top-full z-40 mt-1.5 max-h-[70vh] w-[300px] max-w-[calc(100vw-40px)] overflow-y-auto overscroll-contain p-4 shadow-[var(--shadow)]"
              >
                <div className="mb-3 flex items-center justify-between gap-3 border-b border-line pb-3">
                  <div className="text-[13px] font-semibold">{t("All marks")}</div>
                  <Switch
                    on={allMarks}
                    label={t("All marks")}
                    onClick={() => setFlags((f) => ({ ...f, ...Object.fromEntries(markKeys.map((k) => [k, !allMarks])) }))}
                  />
                </div>
                <div className="space-y-3.5">
                  {keys.map((k) => (
                    <div key={k} className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[13px] font-medium">
                          {k === "pumpCalls" && <SourceIcon source="pump" />}
                          {k === "gmgnCalls" && <SourceIcon source="gmgn" />}
                          {flagInfo[k].label}
                        </div>
                        <div className="mt-0.5 text-[11.5px] leading-snug text-muted">{flagInfo[k].hint}</div>
                      </div>
                      <Switch on={flags[k]} label={flagInfo[k].label} onClick={() => toggle(k)} />
                    </div>
                  ))}
                </div>
                <div className="mt-3 border-t border-line pt-2.5 text-[11px] text-subtle">{t("Marks appear on the candles once trades match the filter.")}</div>
              </div>
            )}
          </div>
          <Tabs
            size="sm"
            value={mode}
            onChange={setMode}
            items={[
              { value: "candles", label: t("Candles") },
              { value: "line", label: t("Line") },
            ]}
          />
          <div className="no-scrollbar max-w-full overflow-x-auto">
            <Tabs size="sm" value={iv} onChange={setInterval} items={INTERVALS.map((x) => ({ value: x.value, label: period(x.label) }))} />
          </div>
        </div>
      </div>
      <div className="relative w-full overflow-hidden" style={{ height }}>
        <div ref={box} className="absolute inset-0" />
        <span
          className="display pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-[clamp(40px,9vw,84px)] tracking-[0.08em] text-ink opacity-[0.04] select-none"
          aria-hidden
        >
          {BRAND}
        </span>
        {base.isLoading && !scaled.length && <Skeleton className="absolute inset-3" />}
        {err && <div className="absolute inset-0 grid place-items-center text-[13px] text-down">{t("Couldn't load the chart. Retrying…")}</div>}
        {empty && <div className="absolute inset-0 grid place-items-center text-[13px] text-muted">{t("No trades yet.")}</div>}
        {manual && (
          <button
            type="button"
            onClick={() => {
              chartRef.current?.priceScale("right").applyOptions({ autoScale: true });
              setManual(false);
            }}
            className="label absolute top-2 right-[76px] z-10 rounded-[6px] max-sm:top-auto max-sm:bottom-9 border border-line-2 bg-glass px-2 py-1 text-[10px] text-ink backdrop-blur hover:border-ink"
          >
            {t("Auto scale")}
          </button>
        )}
        {/* a light tint rather than a fill of its own, so it keeps the chart's colour; the blur keeps it readable over
            candles and marks. With nothing under the pointer it shows the last candle. */}
        {now && (
          <div className="pointer-events-none absolute top-2 left-2 z-10 w-max max-w-[calc(100%-70px)] min-w-[222px] select-none">
            <div className="frame rounded-[12px] border bg-panel/55 bg-[linear-gradient(180deg,rgba(248,249,248,0.06),rgba(248,249,248,0.02))] px-3 py-2.5 shadow-[inset_0_1px_0_rgba(248,249,248,0.12),0_8px_20px_-10px_rgba(0,0,0,0.6)] backdrop-blur-xl">
              <div className="num flex items-center justify-between gap-4 text-[10.5px] leading-none whitespace-nowrap text-muted">
                <span>{dateTime(now.time)}</span>
                {ath > 0 && (
                  <span className="text-up">
                    {t("ATH")} {fmtAxis(ath)}
                  </span>
                )}
              </div>
              <div className="num mt-2 flex items-center justify-between gap-4 leading-none whitespace-nowrap">
                <span className="text-[24px] tracking-tight sm:text-[26px]">{fmtAxis(now.close)}</span>
                <span className={cx("rounded-[6px] px-1.5 py-1 text-[13px] font-semibold", move < 0 ? "bg-bear/15 text-bear" : move > 0 ? "bg-bull/15 text-bull" : "bg-panel-2 text-muted")}>
                  {fmtPct(move)}
                </span>
              </div>
              <div className="mt-2 flex items-center justify-between gap-4 border-t border-line pt-2 leading-none whitespace-nowrap">
                <span className="text-[11.5px] text-muted">{t("Volume")}</span>
                <span className="num text-[15px] font-semibold text-ink">
                  {coinUsd > 0 ? fmtUsd(now.volume * coinUsd) : `${num(now.volume)} ${NETWORK.symbol}`}
                </span>
              </div>
            </div>
          </div>
        )}
        {card && box.current && (
          <MarkerCard
            key={card.id}
            meta={card.meta}
            x={card.x}
            y={card.y}
            box={box.current}
            tk={tk}
            coinUsd={coinUsd}
            onEnter={() => {
              inCard.current = true;
              clearTimeout(hideTimer.current);
            }}
            onLeave={() => {
              inCard.current = false;
              setCard(null);
            }}
            onShare={(m) => {
              if (m.kind === "call") setShare({ title: t("Share call"), text: callShareText(t, tk.symbol, m.c.text, money(m.c.mcap)) });
              else setShare({ title: t("Share"), text: t("{sym} on {brand}", { sym: "$" + sym, brand: BRAND }) });
              setCard(null);
            }}
          />
        )}
      </div>
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={t("Drag to resize the chart")}
        title={t("Drag to resize the chart")}
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { y: e.clientY, h: height };
          setDragging(true);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d) setHeight(Math.max(CHART_MIN_H, Math.min(CHART_MAX_H, d.h + e.clientY - d.y)));
        }}
        onPointerUp={(e) => {
          if (!drag.current) return;
          drag.current = null;
          setDragging(false);
          e.currentTarget.releasePointerCapture(e.pointerId);
          chartHeight.set(height);
        }}
        onPointerCancel={() => {
          drag.current = null;
          setDragging(false);
        }}
        onDoubleClick={() => {
          const h = chartDefaultHeight();
          setHeight(h);
          chartHeight.set(h);
        }}
        className="group flex h-4 w-full cursor-ns-resize touch-none items-center justify-center border-t border-line select-none"
      >
        <span className={cx("flex flex-col gap-[3px] rounded-full px-3 py-0.5 transition-colors", dragging ? "bg-panel-2" : "group-hover:bg-panel-2")}>
          <i className={cx("block h-[2px] w-7 rounded-full transition-colors", dragging ? "bg-ink" : "bg-line-2 group-hover:bg-muted")} />
          <i className={cx("block h-[2px] w-7 rounded-full transition-colors", dragging ? "bg-ink" : "bg-line-2 group-hover:bg-muted")} />
        </span>
      </div>
      {share && <ShareDialog open onClose={() => setShare(null)} title={share.title} text={share.text} url={tokenUrl(tk.address)} />}
    </div>
  );
}

// ---------------------------------------------------------------- the card shown over a hovered mark
function MarkerCard({
  meta,
  x,
  y,
  box,
  tk,
  coinUsd,
  onEnter,
  onLeave,
  onShare,
}: {
  meta: Meta;
  x: number;
  y: number;
  box: HTMLElement;
  tk: TokenFull;
  coinUsd: number;
  onEnter: () => void;
  onLeave: () => void;
  onShare: (m: Meta) => void;
}) {
  const t = useT();
  const money = useMoney();
  const ref = useRef<HTMLDivElement>(null);
  const [h, setH] = useState(200);
  useLayoutEffect(() => {
    if (ref.current) setH(ref.current.offsetHeight);
  }, [meta]);
  useEffect(() => {
    const off = () => onLeave();
    window.addEventListener("scroll", off, { capture: true, passive: true });
    return () => window.removeEventListener("scroll", off, { capture: true });
  }, [onLeave]);
  const sym = cleanSymbol(tk.symbol);
  const sinceOf = useSince();
  const interactive = meta.kind === "call" || meta.kind === "fee" || meta.kind === "out" || meta.kind === "more";
  const W = interactive ? 264 : 230;
  const r = box.getBoundingClientRect();
  const right = x + 16 + W <= r.width - 8;
  const left = Math.max(8, Math.min(window.innerWidth - W - 8, r.left + (right ? x + 16 : x - 16 - W)));
  const top = Math.max(8, Math.min(r.top + y - 36, window.innerHeight - h - 8));
  const okb = (v: number) => `${v.toFixed(v < 0.01 ? 6 : 4)} ${NETWORK.symbol}`;

  let body: ReactNode;
  if (meta.kind === "dev") {
    body = (
      <>
        <div className={cx("label text-[10px]", meta.buy ? "text-bull" : "text-bear")}>
          {meta.buy ? t("Dev bought") : t("Dev sold")}
          {meta.n > 1 ? ` · ${tradesText(t, meta.n)}` : ""}
        </div>
        <div className="num mt-1.5 text-[18px] leading-none">
          {num(meta.tokens)} {sym}
        </div>
        <div className="num mt-1 text-[12px] text-muted">
          {okb(meta.eth)}
          {coinUsd > 0 ? ` · ${money(meta.eth)}` : ""}
        </div>
        <div className="mt-1.5 text-[11px] text-subtle">{t("Click to see all the dev's trades")}</div>
      </>
    );
  } else if (meta.kind === "burn") {
    body = (
      <>
        <div className="label text-[10px]">🔥 {meta.b.n > 1 ? t("{n} burns in this candle", { n: meta.b.n }) : t("Burned for good")}</div>
        <div className="num mt-1.5 text-[18px] leading-none">
          {num(meta.b.tokens)} {sym}
        </div>
        <div className="num mt-1 text-[12px] text-muted">
          {t("{p} of the supply", { p: shareStr((meta.b.tokens / tk.total_supply) * 100) })}
          {coinUsd > 0 ? ` · ${money(meta.b.tokens * tk.price)}` : ""}
        </div>
        {!!meta.b.tx && <div className="mt-1.5 text-[11px] text-subtle">{t("Click to see the burn on the explorer ↗")}</div>}
      </>
    );
  } else if (meta.kind === "out") {
    const c = meta.c;
    body = (
      <>
        <span className="pointer-events-none absolute inset-x-0 top-0 h-[2px]" style={{ background: SOURCE_COLOR[c.source] }} aria-hidden />
        <div className="flex items-center gap-2.5">
          <CallerLink c={c} className="shrink-0">
            <CallerAvatar c={c} size={30} />
          </CallerLink>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <CallerLink c={c} className="min-w-0 truncate text-[13.5px] font-semibold hover:underline">
                {callerName(t, c)}
              </CallerLink>
              <CallerTag c={c} />
            </div>
            <span className="flex items-center gap-1 text-[11px] text-muted">
              <SourceIcon source={c.source} className="size-3" /> {SOURCE_NAME[c.source]}
            </span>
          </div>
          <Ago ts={c.ts} className="shrink-0 self-start text-[11px] text-subtle" />
        </div>
        <OutsideText c={c} className="mt-2 line-clamp-5 text-[14px] leading-snug font-medium" />
        <div className="mt-2 flex flex-wrap gap-1.5 text-[11.5px]">
          <OutsideFigures c={c} since={sinceOf(c, tk.mcap)} />
        </div>
        <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-line pt-2 text-[11px] text-subtle">
          <span>{sourceCredit(t, c.source)}</span>
          {!!c.likes && <span className="num">♥ {c.likes}</span>}
        </div>
      </>
    );
  } else if (meta.kind === "more") {
    body = (
      <>
        <div className="label text-[10px]">{t("More calls in this candle: {n}", { n: meta.list.length })}</div>
        <ul className="mt-2 max-h-[260px] space-y-2 overflow-y-auto overscroll-contain">
          {meta.list.map((c) => (
            <li key={c.id} className="flex items-start gap-2">
              <CallerAvatar c={c} size={22} />
              <div className="min-w-0 flex-1 text-[12.5px] leading-snug">
                <span className="flex min-w-0 items-center gap-1">
                  <SourceIcon source={c.source} className="size-3" />
                  <CallerLink c={c} className="min-w-0 truncate font-semibold hover:underline">
                    {callerName(t, c)}
                  </CallerLink>
                </span>
                {c.text && <span className="line-clamp-2 text-muted">{c.text}</span>}
              </div>
            </li>
          ))}
        </ul>
        <div className="mt-2.5 border-t border-line pt-2 text-[11px] text-subtle">{[...new Set(meta.list.map((c) => c.source))].map((s) => sourceCredit(t, s)).join(" · ")}</div>
      </>
    );
  } else if (meta.kind === "call" || meta.kind === "fee") {
    const who = meta.kind === "call" ? meta.c.address : meta.f.to;
    const profile = meta.kind === "call" ? meta.c.profile : meta.profile;
    const pos = meta.kind === "call" ? meta.c.position : null;
    const ts = meta.kind === "call" ? meta.c.created_at : meta.f.ts;
    const toneText = meta.kind === "fee" ? "text-gold" : "text-ink";
    const toneBg = meta.kind === "fee" ? "bg-gold" : "bg-ink";
    const href = `/profile/${who.toLowerCase()}`;
    const signed = (v: number) => signedWith(money, v);
    body = (
      <>
        <span className={cx("pointer-events-none absolute inset-x-0 top-0 h-[2px]", toneBg)} aria-hidden />
        <div className="flex items-center gap-2.5">
          <Link to={href} className="shrink-0" title={t("Open profile")}>
            <Avatar src={profile?.avatar} address={who} size={30} />
          </Link>
          <Link to={href} className="min-w-0 flex-1">
            <span className={cx("block truncate text-[13.5px] font-semibold hover:underline", !profile?.name && "hex")}>{profile?.name || shortAddr(who)}</span>
            <span className="block truncate text-[11px] text-muted">{shortAddr(who)}</span>
          </Link>
          <span className="flex shrink-0 items-center gap-1.5 self-start">
            <Ago ts={ts} className="text-[11px] text-subtle" />
            {meta.kind !== "fee" && (
              <button
                type="button"
                onClick={() => onShare(meta)}
                title={t("Share")}
                aria-label={t("Share")}
                className="grid size-6 place-items-center rounded-[6px] border border-line text-[11px] text-muted transition hover:border-line-2 hover:text-ink"
              >
                ↗
              </button>
            )}
          </span>
        </div>
        {pos && (
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className={cx("num text-[20px] leading-none", toneOf(pos.pnl))}>{signed(pos.pnl)}</span>
            <span className={cx("num text-[11.5px]", toneOf(pos.pnl))}>{pctStr(pos.pnlPct, 0)}</span>
          </div>
        )}
        <div className="mt-2 flex min-w-0 items-center gap-1.5 text-[12px]">
          <span
            className={cx(
              "inline-flex shrink-0 items-center gap-1 rounded-[5px] px-1.5 py-0.5 font-mono text-[10px] tracking-[0.08em] text-bg uppercase",
              toneBg,
            )}
          >
            {meta.kind === "fee" ? `$ ${t("Claimed fees")}` : t("Call")}
          </span>
          {meta.kind === "call" && <span className="num truncate text-muted">{t("at {m} mcap", { m: money(meta.c.mcap) })}</span>}
        </div>
        {meta.kind === "fee" && (
          <div className="mt-2">
            <span className={cx("num block text-[20px] leading-none", toneText)}>{money(meta.f.amount)}</span>
            <span className="num mt-1 block text-[11.5px] text-muted">
              {okb(meta.f.amount)} · {t("creator fees from this token")}
            </span>
            <span className="mt-2.5 flex items-center justify-between gap-2 border-t border-line pt-2 text-[12px]">
              <a href={explorerUrl.tx(meta.f.tx_hash)} target="_blank" rel="noreferrer" className="hex text-muted hover:text-ink">
                {shortAddr(meta.f.tx_hash, 10, 6)} ↗
              </a>
              <Link to={`/token/${tk.address.toLowerCase()}/fees`} className={cx("font-medium hover:underline", toneText)}>
                {t("Claim history")} →
              </Link>
            </span>
          </div>
        )}
        {meta.kind === "call" && <p className="mt-2 line-clamp-4 text-[14.5px] leading-snug font-medium break-words whitespace-pre-line">{meta.c.text}</p>}
        {pos && (
          <dl className="mt-2 space-y-1 border-t border-line pt-2 text-[12px]">
            <div className="flex justify-between">
              <dt className="text-muted">{t("Total PnL")}</dt>
              <dd className={cx("num", toneOf(pos.pnl))}>
                {signed(pos.pnl)} ({pctStr(pos.pnlPct, 0)})
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">{t("Unrealized")}</dt>
              <dd className={cx("num", toneOf(pos.unrealized))}>{signed(pos.unrealized)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">{t("Holding")}</dt>
              <dd className="num">
                {money(pos.value)} <span className="text-muted">({shareStr(pos.share)})</span>
              </dd>
            </div>
          </dl>
        )}
      </>
    );
  }
  return createPortal(
    <div
      ref={ref}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      className={cx("panel rise fixed z-[60] overflow-hidden p-3 shadow-[var(--shadow)] backdrop-blur-md", !interactive && "pointer-events-none")}
      style={{ left, top, width: W }}
    >
      {body}
    </div>,
    document.body,
  );
}
