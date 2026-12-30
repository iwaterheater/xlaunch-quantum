import type { TraderWindow } from "@/lib/types";
import type { T } from "@/lib/i18n";
import { cx } from "@/components/ui";

// Rank emblems: a lattice cell. The higher the rank, the more of its nodes are lit and the stronger its color.

type Tier = { color: string; lit: number; glow: boolean };

export function rankTier(rank: number | null | undefined): Tier {
  if (rank === 1) return { color: "var(--accent)", lit: 9, glow: true };
  if (rank === 2) return { color: "var(--gold)", lit: 8, glow: true };
  if (rank === 3) return { color: "var(--warn)", lit: 7, glow: true };
  if (rank != null && rank <= 10) return { color: "var(--accent)", lit: 5, glow: false };
  if (rank != null && rank <= 50) return { color: "var(--gold)", lit: 3, glow: false };
  if (rank != null) return { color: "var(--muted)", lit: 2, glow: false };
  return { color: "var(--subtle)", lit: 0, glow: false };
}

export const rankColor = (rank: number | null | undefined) => rankTier(rank).color;

export function rankTitle(t: T, rank: number | null | undefined) {
  if (rank === 1) return t("Champion");
  if (rank === 2) return t("Runner-up");
  if (rank === 3) return t("Third place");
  if (rank != null && rank <= 10) return t("Top 10");
  if (rank != null && rank <= 50) return t("Top 50");
  if (rank == null) return t("Unranked");
  return t("Ranked");
}

/** "today", "this week"… for sentences like "No trades {span}". */
export function windowSpan(t: T, w: TraderWindow) {
  return w === "24h" ? t("today") : w === "7d" ? t("this week") : w === "30d" ? t("this month") : t("all time");
}

// Lighting order: center first, then the diagonal, then the rest, so every tier draws a symmetric figure.
const ORDER = [4, 0, 8, 2, 6, 1, 7, 3, 5];

/** A diamond lattice cell with 3×3 nodes; lit nodes and color follow the rank. */
export function RankMark({ rank, size = 40, className }: { rank: number | null | undefined; size?: number; className?: string }) {
  const tier = rankTier(rank);
  const lit = new Set(ORDER.slice(0, tier.lit));
  const p = [12, 24, 36];
  const nodes = p.flatMap((y) => p.map((x) => [x, y] as const));
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} className={cx("shrink-0", className)} aria-hidden>
      {tier.glow && <circle cx="24" cy="24" r="22" fill={tier.color} opacity="0.12" />}
      <g transform="rotate(45 24 24)">
        <rect
          x="7"
          y="7"
          width="34"
          height="34"
          rx="4"
          fill="var(--panel)"
          stroke={tier.color}
          strokeOpacity={rank == null ? 0.5 : 0.85}
          strokeWidth="1.2"
          strokeDasharray={rank == null ? "3 3" : undefined}
        />
        {p.map((v) => (
          <g key={v} stroke={tier.color} strokeOpacity="0.22" strokeWidth="0.8">
            <line x1="12" y1={v} x2="36" y2={v} />
            <line x1={v} y1="12" x2={v} y2="36" />
          </g>
        ))}
        {/* the lit nodes joined along the lattice */}
        {nodes.map(([x, y], i) => {
          const right = i % 3 < 2 ? i + 1 : -1;
          const down = i + 3 < 9 ? i + 3 : -1;
          return (
            <g key={i} stroke={tier.color} strokeWidth="1.4" strokeLinecap="round">
              {right >= 0 && lit.has(i) && lit.has(right) && <line x1={x} y1={y} x2={nodes[right][0]} y2={y} />}
              {down >= 0 && lit.has(i) && lit.has(down) && <line x1={x} y1={y} x2={x} y2={nodes[down][1]} />}
            </g>
          );
        })}
        {nodes.map(([x, y], i) => (
          <circle key={"n" + i} cx={x} cy={y} r={lit.has(i) ? 2.6 : 1.3} fill={lit.has(i) ? tier.color : "var(--subtle)"} opacity={lit.has(i) ? 1 : 0.6} />
        ))}
      </g>
    </svg>
  );
}

/** The rank number in a small mono cell, with an emblem for the podium places. */
export function RankCell({ rank, className }: { rank: number; className?: string }) {
  if (rank <= 3)
    return (
      <span className={cx("relative inline-flex items-center justify-center", className)} title={`#${rank}`}>
        <RankMark rank={rank} size={30} />
        <span className="sr-only">{rank}</span>
      </span>
    );
  return <span className={cx("num text-[12.5px] text-subtle", className)}>{rank}</span>;
}
