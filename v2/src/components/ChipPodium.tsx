import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { cx } from "./ui";

// A top three as processors on a board, in the hero's look (styles/chip.css): each place a chip package seen from
// the front (a silver lid, a black body with fins and its place in lime or silver, a dark substrate with pins),
// standing on lime traces with light running down them. First in the middle and tallest. Used by the landing's
// leaders, the leaderboard and today's top callers.

export interface PodiumPlace {
  key: string;
  /** Where the face, the name and the chip lead. */
  to: string;
  /** What a screen reader says for the place. */
  label?: string;
  avatar: (size: number) => ReactNode;
  /** A small caption over the name. */
  title?: ReactNode;
  name: ReactNode;
  value: ReactNode;
  valueClass?: string;
  /** Under the value; may hold its own links. */
  sub?: ReactNode;
}

/** Left to right: second, first, third. */
const ORDER = [1, 0, 2];
const WIDTH = [1, 0.86, 0.86];
const PINS = [11, 8, 8];
const SIZES = {
  lg: {
    avatar: [76, 58, 58],
    body: ["h-[118px] md:h-[172px]", "h-[86px] md:h-[122px]", "h-[66px] md:h-[92px]"],
    num: ["text-[42px] md:text-[64px]", "text-[32px] md:text-[46px]", "text-[28px] md:text-[40px]"],
    lid: "h-[12px] md:h-[16px]",
    pins: "h-[8px] md:h-[10px]",
    floor: "h-[64px] md:h-[84px]",
    gap: "gap-3 md:gap-6",
    gapPx: [12, 24],
    pad: "pt-3 md:pt-5",
    width: "max-w-[1180px]",
    value: "text-[13px] md:text-[17px]",
  },
  sm: {
    avatar: [60, 46, 46],
    body: ["h-[74px] md:h-[96px]", "h-[56px] md:h-[70px]", "h-[44px] md:h-[54px]"],
    num: ["text-[28px] md:text-[38px]", "text-[22px] md:text-[28px]", "text-[20px] md:text-[24px]"],
    lid: "h-[9px] md:h-[11px]",
    pins: "h-[6px] md:h-[8px]",
    floor: "h-[40px] md:h-[52px]",
    gap: "gap-3 md:gap-5",
    gapPx: [12, 20],
    pad: "pt-1.5 md:pt-2",
    width: "max-w-[760px]",
    value: "text-[13px] md:text-[15px]",
  },
} as const;
type Size = keyof typeof SIZES;

/** `places` is first, second, third; `code` is engraved on the chips after their part number, like "PNL 24H". */
export function ChipPodium({ places, code, size = "lg", className }: { places: (PodiumPlace | undefined)[]; code: string; size?: Size; className?: string }) {
  const s = SIZES[size];
  return (
    <div className={cx("mx-auto w-full", s.width, className)}>
      <div className={cx("grid grid-cols-3 items-end", s.gap)}>
        {ORDER.map((i) => {
          const p = places[i];
          return p ? <Place key={p.key} p={p} i={i} code={code} size={size} /> : <div key={i} />;
        })}
      </div>
      <Traces present={ORDER.map((i) => !!places[i])} gaps={s.gapPx} className={s.floor} />
    </div>
  );
}

function Place({ p, i, code, size }: { p: PodiumPlace; i: number; code: string; size: Size }) {
  const s = SIZES[size];
  const first = i === 0;
  return (
    <div className="group relative flex min-w-0 flex-col items-center text-center">
      <Link to={p.to} aria-label={p.label} className="flex max-w-full min-w-0 flex-col items-center">
        <span className="relative">
          {first && (
            // a glass case round the first, like the one over the hero's rocket
            <span
              aria-hidden
              className={cx(
                "absolute rounded-[16px] border border-white/20 bg-[linear-gradient(180deg,rgba(255,255,255,0.08),transparent_70%)]",
                size === "lg" ? "-inset-4 md:-inset-5" : "-inset-3",
              )}
            />
          )}
          <span
            className={cx(
              "relative inline-flex rounded-full ring-2 transition group-hover:scale-105",
              first ? "shadow-[0_0_30px_-4px_var(--accent)] ring-accent" : "ring-line-2",
            )}
          >
            {p.avatar(s.avatar[i])}
          </span>
        </span>
        {p.title && <span className={cx("label mt-3 hidden text-[9.5px] md:block", first && "md:mt-5")}>{p.title}</span>}
        <span
          className={cx(
            "max-w-full min-w-0 truncate text-[13.5px] font-semibold group-hover:text-accent",
            p.title ? "mt-2 md:mt-0.5" : first && size === "lg" ? "mt-3 md:mt-5" : "mt-3",
          )}
        >
          {p.name}
        </span>
      </Link>
      <span className={cx("num leading-tight font-medium", s.value, p.valueClass)}>{p.value}</span>
      {p.sub && <span className="mt-0.5 flex max-w-full min-w-0 justify-center">{p.sub}</span>}

      <Link
        to={p.to}
        tabIndex={-1}
        aria-hidden
        className={cx("mt-4 flex flex-col transition duration-300 group-hover:-translate-y-1", i ? "w-[86%]" : "w-full")}
      >
        <span className={cx("chip-lid", s.lid)} />
        <span className={cx("chip-body relative flex flex-col items-center justify-center", s.pad, s.body[i])}>
          {first && <span aria-hidden className="absolute top-[28%] left-3 size-1.5 rounded-full bg-accent shadow-[0_0_8px_2px_var(--accent)]" />}
          <span className={cx("display leading-none", first ? "chip-lime" : "chip-silver", s.num[i])}>{String(i + 1).padStart(2, "0")}</span>
          <span
            className={cx(
              "mt-1.5 max-w-full truncate px-1 font-mono tracking-[0.14em] uppercase",
              size === "lg" ? "text-[8px] md:text-[9.5px]" : "text-[7.5px] md:text-[8.5px]",
              first ? "text-accent/80" : "text-subtle",
            )}
          >
            <span className="max-sm:hidden">XL-0{i + 1} · </span>
            {code}
          </span>
        </span>
        <span className={cx("chip-pins", s.pins)} />
      </Link>
    </div>
  );
}

/** The size of an element, kept up to date. */
function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

/** The board under the chips: lime traces fanning down from each chip's pins, pads at some ends, light running. */
function Traces({ present, gaps, className }: { present: boolean[]; gaps: readonly [number, number]; className?: string }) {
  const [box, { w, h }] = useSize<HTMLDivElement>();
  const lines: { d: string; pad?: [number, number]; hot: boolean; run: boolean; delay: number }[] = [];
  if (w) {
    const gap = window.matchMedia("(min-width: 768px)").matches ? gaps[1] : gaps[0];
    const col = (w - 2 * gap) / 3;
    ORDER.forEach((i, k) => {
      if (!present[k]) return;
      const cw = col * WIDTH[i] * 1.06 - 12; // the pins row: a little wider than the body, less its ends
      const mid = k * (col + gap) + col / 2;
      const n = PINS[i];
      for (let j = 0; j < n; j++) {
        const x = mid - cw / 2 + ((j + 0.5) / n) * cw;
        const off = (x - mid) / (cw / 2); // -1 .. 1 across the chip
        const drop = Math.min(h * 0.2, 8) + (1 - Math.abs(off)) * Math.min(h * 0.15, 10);
        const dx = off * (col * 0.22);
        const short = j % 3 === 1;
        const bend = { x: x + dx, y: drop + Math.abs(dx) * Math.min(1, h / 84) };
        const endY = short ? Math.min(h - 4, bend.y + 10 + (j % 2) * 6) : h;
        const d = `M${x.toFixed(1)} 0V${drop.toFixed(1)}L${bend.x.toFixed(1)} ${bend.y.toFixed(1)}V${endY.toFixed(1)}`;
        lines.push({ d, pad: short ? [bend.x, endY] : undefined, hot: short && (j + i) % 2 === 0, run: (j + k) % 2 === 0, delay: (j * 0.37 + k * 0.9) % 3.2 });
      }
    });
  }
  return (
    <div ref={box} aria-hidden className={cx("relative border-t border-accent/30 [mask-image:linear-gradient(180deg,#000_45%,transparent)]", className)}>
      {w > 0 && (
        <svg viewBox={`0 0 ${w} ${h}`} className="absolute inset-0 size-full overflow-visible" fill="none" strokeLinecap="round" strokeLinejoin="round">
          {lines.map((l, n) => (
            <path key={n} d={l.d} stroke="var(--accent)" strokeOpacity="0.55" strokeWidth="1.3" />
          ))}
          {lines.map((l, n) =>
            l.run ? (
              <path
                key={`r${n}`}
                d={l.d}
                stroke="var(--accent-2)"
                strokeWidth="2"
                strokeDasharray="7 143"
                className="chip-trace-run [filter:drop-shadow(0_0_4px_var(--accent))]"
                style={{ animationDelay: `-${l.delay}s` }}
              />
            ) : null,
          )}
          {lines.map((l, n) =>
            l.pad ? (
              <circle
                key={`p${n}`}
                cx={l.pad[0]}
                cy={l.pad[1]}
                r="2.6"
                fill={l.hot ? "var(--ink)" : "var(--bg)"}
                stroke={l.hot ? "none" : "var(--accent)"}
                strokeWidth="1.2"
                className={l.hot ? "[filter:drop-shadow(0_0_4px_var(--ink))]" : undefined}
              />
            ) : null,
          )}
        </svg>
      )}
    </div>
  );
}
