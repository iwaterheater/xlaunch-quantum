import { useId, type ReactNode } from "react";
import { cx } from "./ui";

// Icons drawn like the hero's board: lime traces with a lit gradient, vias as rings, a bright pad here and there.
// One 48 × 48 drawing per name; `ChipIconTile` puts one on a small chip with pins down its sides.

export type ChipIconName = "mint" | "curve" | "done" | "ranks" | "calls" | "stack";

const pad = (x: number, y: number, r = 2) => <circle key={`${x}-${y}`} cx={x} cy={y} r={r} className="chip-icon-pad" />;
const via = (x: number, y: number, r = 1.7) => <circle key={`v${x}-${y}`} cx={x} cy={y} r={r} className="chip-icon-via" />;

const DRAW: Record<ChipIconName, ReactNode> = {
  // a new chip: a package with pins on every side and a plus on the die
  mint: (
    <>
      <rect x="14" y="14" width="20" height="20" rx="3" />
      <path d="M19 14V9M24 14V7M29 14V9M19 34v5M24 34v7M29 34v5M14 19H9M14 24H7M14 29H9M34 19h5M34 24h7M34 29h5" />
      <path d="M24 19.5v9M19.5 24h9" className="chip-icon-hot" />
      {via(24, 7)}
      {via(7, 24)}
      {via(41, 24)}
      {pad(24, 41)}
      <circle cx="17.6" cy="17.6" r="0.9" className="chip-icon-dot" />
    </>
  ),
  // a rising price on a board: axes as traces, vias along the curve, a pad at the top
  curve: (
    <>
      <path d="M7 41h34M7 41V9M15 41v2.5M23 41v2.5M31 41v2.5" />
      <path d="M8 38.5C21 37.5 28 30 32 21S38 10.5 41.5 9" className="chip-icon-hot" />
      {via(17, 36.4)}
      {via(27.2, 30.2)}
      {via(34, 17.4)}
      {pad(41.5, 9, 2.4)}
    </>
  ),
  // a lock made of a chip: the shackle a trace, pins under the body, a lit keyhole
  done: (
    <>
      <path d="M17 22v-5a7 7 0 0 1 14 0v5" className="chip-icon-hot" />
      <rect x="11" y="22" width="26" height="17" rx="3" />
      <path d="M16 39v4M21 39v4M27 39v4M32 39v4" />
      {pad(24, 29.5, 2.3)}
      <path d="M24 31.8v3.2" />
      {via(17, 17)}
    </>
  ),
  // three chips standing like a podium, a crown over the first
  ranks: (
    <>
      <path d="M5 41h38" />
      <rect x="8" y="27" width="9" height="14" rx="1.5" />
      <rect x="19.5" y="20" width="9" height="21" rx="1.5" className="chip-icon-hot" />
      <rect x="31" y="31" width="9" height="10" rx="1.5" />
      <path d="M19.5 13.5 21.5 8l2.5 3 2.5-3 2 5.5z" className="chip-icon-hot" />
      {pad(24, 6, 1.4)}
      {via(12.5, 23.5, 1.3)}
      {via(35.5, 27.5, 1.3)}
    </>
  ),
  // a call: a speech bubble with a check and a lit pad
  calls: (
    <>
      <path d="M11 11h25a3 3 0 0 1 3 3v15a3 3 0 0 1-3 3H22l-7 6.5V32h-4a3 3 0 0 1-3-3V14a3 3 0 0 1 3-3z" />
      <path d="m16.5 21.5 4.5 4.5 9.5-9.5" className="chip-icon-hot" />
      {pad(39, 11, 3)}
      {via(15, 38.5, 1.3)}
    </>
  ),
  // our own stack: three boards one over another, each wired out to a via
  stack: (
    <>
      <path d="m24 7 15 7.5L24 22 9 14.5z" className="chip-icon-hot" />
      <path d="m9 21.5 15 7.5 15-7.5M9 28.5 24 36l15-7.5" />
      <path d="M39 14.5h3M39 21.5h3M39 28.5h3" />
      {via(43.5, 14.5, 1.4)}
      {via(43.5, 21.5, 1.4)}
      {via(43.5, 28.5, 1.4)}
      {pad(24, 14.5, 1.8)}
    </>
  ),
};

export function ChipIcon({ name, size = 48, className }: { name: ChipIconName; size?: number; className?: string }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg
      viewBox="0 0 48 48"
      width={size}
      height={size}
      className={cx("chip-icon shrink-0", className)}
      fill="none"
      stroke={`url(#${id})`}
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <defs>
        <linearGradient id={id} x1="6" y1="6" x2="42" y2="42" gradientUnits="userSpaceOnUse">
          <stop offset="0" style={{ stopColor: "var(--accent-2)" }} />
          <stop offset="1" style={{ stopColor: "var(--accent)" }} />
        </linearGradient>
      </defs>
      {DRAW[name]}
    </svg>
  );
}

/** An icon on a small chip: a dark package with silver pins down both sides. */
export function ChipIconTile({ name, className }: { name: ChipIconName; className?: string }) {
  return (
    <span className={cx("chip-icon-tile relative grid size-12 shrink-0 place-items-center rounded-[10px]", className)}>
      <ChipIcon name={name} size={30} />
    </span>
  );
}
