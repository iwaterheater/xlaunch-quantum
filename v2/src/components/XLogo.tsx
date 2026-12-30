import { cx } from "./ui";

// The X logo, as published in X's brand toolkit (the 1200 × 1227 mark). Use it as is: one colour, no outline,
// no rotation. `X_PATH` is also drawn in points by the launch page's X fee scene.

export const X_PATH =
  "M714.163 519.284L1160.89 0H1055.03L667.137 450.887L357.328 0H0L468.492 681.821L0 1226.37H105.866L515.491 750.218L842.672 1226.37H1200L714.137 519.284H714.163ZM569.165 687.828L521.697 619.934L144.011 79.6944H306.615L611.412 515.685L658.88 583.579L1055.08 1150.3H892.476L569.165 687.854V687.828Z";
export const X_VIEW = [1200, 1227] as const;

export function XLogo({ className, title }: { className?: string; title?: string }) {
  return (
    <svg
      viewBox={`0 0 ${X_VIEW[0]} ${X_VIEW[1]}`}
      fill="currentColor"
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className={cx("shrink-0", className)}
    >
      <path d={X_PATH} />
    </svg>
  );
}
