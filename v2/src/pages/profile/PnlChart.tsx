import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { cx, Skeleton, Tabs } from "@/components/ui";
import { useMoney, useUserPnl } from "@/lib/api";
import { period } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { TraderWindow } from "@/lib/types";
import { WINDOWS } from "../leaders/api";
import { signedMoney } from "../leaders/Podium";
import { windowSpan } from "../leaders/RankMark";

// Account PnL over a window, as a smooth line you can scrub: realized plus open positions at each point.

const H = 220;
const PAD = 18;

/** Monotone cubic through the points, so the line never overshoots between samples. */
function monotonePath(xs: number[], ys: number[]) {
  const n = xs.length;
  if (n < 2) return "";
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i] || 1));
  const m = [d[0]];
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  m.push(d[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i],
      b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) {
      const k = 3 / Math.sqrt(s);
      m[i] = k * a * d[i];
      m[i + 1] = k * b * d[i];
    }
  }
  let p = `M${xs[0].toFixed(1)},${ys[0].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const h = (xs[i + 1] - xs[i]) / 3;
    p += `C${(xs[i] + h).toFixed(1)},${(ys[i] + m[i] * h).toFixed(1)} ${(xs[i + 1] - h).toFixed(1)},${(ys[i + 1] - m[i + 1] * h).toFixed(1)} ${xs[i + 1].toFixed(1)},${ys[i + 1].toFixed(1)}`;
  }
  return p;
}

export function PnlChart({ address }: { address: string }) {
  const { t, lang } = useI18n();
  const money = useMoney();
  const [w, setW] = useState<TraderWindow>("7d");
  const { data, isLoading, isError } = useUserPnl(address, w);
  const points = data?.points;
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const id = useId().replace(/:/g, "");

  // measured before paint (and again on resize) so the chart never draws wider than its box
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setWidth(Math.max(200, el.clientWidth));
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(200, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => setHover(null), [w, address]);

  const geo = useMemo(() => {
    if (!points || points.length < 2) return null;
    const vals = points.map((p) => p[1]);
    let lo = Math.min(...vals),
      hi = Math.max(...vals);
    if (hi - lo < 1e-12) {
      lo -= 1e-6;
      hi += 1e-6;
    }
    const pad = (hi - lo) * 0.06;
    lo -= pad;
    hi += pad;
    const t0 = points[0][0];
    const span = Math.max(1, points[points.length - 1][0] - t0);
    const xs = points.map((p) => ((p[0] - t0) / span) * width);
    const ys = points.map((p) => PAD + (1 - (p[1] - lo) / (hi - lo)) * (H - PAD * 2));
    const line = monotonePath(xs, ys);
    return { xs, ys, line, area: `${line}L${width},${H}L0,${H}Z`, zero: lo < 0 && hi > 0 ? PAD + (1 - (0 - lo) / (hi - lo)) * (H - PAD * 2) : null };
  }, [points, width]);

  const n = points?.length ?? 0;
  const at = hover ?? n - 1;
  const first = points?.[0]?.[1] ?? 0;
  const value = points?.[at]?.[1] ?? 0;
  const change = value - first;
  const tone = (points?.[n - 1]?.[1] ?? 0) - first >= 0 ? "text-up" : "text-down";
  const when = (ts: number) =>
    new Date(ts * 1000).toLocaleString(lang, w === "24h" ? { hour: "2-digit", minute: "2-digit" } : { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

  function scrub(e: PointerEvent<SVGSVGElement>) {
    if (!geo) return;
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
    let best = 0;
    for (let i = 1; i < geo.xs.length; i++) if (Math.abs(geo.xs[i] - x) < Math.abs(geo.xs[best] - x)) best = i;
    setHover(best);
  }

  const hx = geo ? geo.xs[at] : 0;
  const hy = geo ? geo.ys[at] : 0;
  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="label">{t("Account PnL")}</div>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className={cx("display num text-[26px] leading-none", value > 0 ? "text-up" : value < 0 ? "text-down" : "text-ink")}>{n ? signedMoney(money, value) : "—"}</span>
            {n > 1 && (
              <span className={cx("num text-[12.5px]", change >= 0 ? "text-up" : "text-down")}>
                {signedMoney(money, change)} <span className="text-muted">· {hover !== null ? when(points![at][0]) : windowSpan(t, w)}</span>
              </span>
            )}
          </div>
        </div>
        <Tabs size="sm" value={w} onChange={setW} items={WINDOWS.map((x) => ({ value: x, label: x === "all" ? t("All") : period(x) }))} />
      </div>
      <div ref={box} className="relative mt-4 select-none" style={{ height: H }}>
        {isLoading ? (
          <Skeleton className="absolute inset-0" />
        ) : !geo ? (
          <div className="bg-lattice grid h-full place-items-center rounded-[12px] border border-dashed border-line-2 text-[13px] text-muted">
            {isError ? t("Couldn't load PnL. Retrying…") : t("No trades yet")}
          </div>
        ) : (
          <svg width={width} height={H} className={cx("block touch-pan-y overflow-visible", tone)} onPointerMove={scrub} onPointerDown={scrub} onPointerLeave={() => setHover(null)}>
            <defs>
              <linearGradient id={`${id}f`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="currentColor" stopOpacity="0.22" />
                <stop offset="1" stopColor="currentColor" stopOpacity="0" />
              </linearGradient>
              <clipPath id={`${id}c`}>
                <rect x="0" y="-20" width={hover !== null ? hx : width} height={H + 40} />
              </clipPath>
            </defs>
            {[0.25, 0.5, 0.75].map((f) => (
              <line key={f} x1="0" x2={width} y1={H * f} y2={H * f} stroke="var(--line)" />
            ))}
            {geo.zero !== null && <line x1="0" x2={width} y1={geo.zero} y2={geo.zero} stroke="var(--line-2)" strokeDasharray="4 6" />}
            <path d={geo.line} fill="none" stroke="var(--line-2)" strokeWidth="2" strokeLinecap="round" />
            <g className={tone} clipPath={`url(#${id}c)`} key={`${w}-${n}`}>
              <path d={geo.area} fill={`url(#${id}f)`} />
              <path d={geo.line} fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" />
            </g>
            {hover !== null && <line x1={hx} x2={hx} y1="0" y2={H} stroke="var(--line-2)" strokeDasharray="3 4" />}
            <g className={tone}>
              {hover === null && (
                <circle cx={hx} cy={hy} r="9" fill="currentColor" opacity="0.25">
                  <animate attributeName="r" values="5;13;5" dur="2s" repeatCount="indefinite" />
                  <animate attributeName="opacity" values="0.35;0;0.35" dur="2s" repeatCount="indefinite" />
                </circle>
              )}
              <circle cx={hx} cy={hy} r="4.5" fill="currentColor" stroke="var(--panel)" strokeWidth="2.5" />
            </g>
          </svg>
        )}
      </div>
    </div>
  );
}
