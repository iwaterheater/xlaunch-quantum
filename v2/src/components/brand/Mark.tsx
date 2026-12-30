import { cx } from "@/components/ui";
import { MARK_COLORS, MARK_PATHS, MARK_VIEW } from "./mark-shape";

// The rocket mark and the wordmark. The exhaust shimmers a little; pointed at, the rocket lifts off its pad (chip.css).

export function LogoMark({ size = 28, className, still, mono }: { size?: number; className?: string; still?: boolean; mono?: boolean }) {
  return (
    <svg viewBox={MARK_VIEW.join(" ")} width={size} height={size} className={cx("xl-mark shrink-0", still && "xl-mark-still", className)} aria-hidden>
      <g className="xl-mark-body">
        {MARK_PATHS.map(([part, d]) => (
          <path key={part} d={d} fill={mono ? "currentColor" : MARK_COLORS[part]} data-part={part} />
        ))}
      </g>
    </svg>
  );
}

/** "XLaunch": the X white, the rest lime. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span translate="no" className={cx("display tracking-[-0.045em]", className)}>
      X<span className="text-accent">Launch</span>
    </span>
  );
}
