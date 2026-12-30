import type { ReactNode } from "react";
import { cx } from "@/components/ui";

// Inputs for the launch form: mono captions, hairline boxes, lime focus.

const fieldCls =
  "w-full min-w-0 border border-line bg-panel-2 px-4 text-[14px] text-ink outline-none transition placeholder:text-subtle focus:border-accent focus:bg-panel disabled:opacity-60";
export const inputCls = "h-10 rounded-full " + fieldCls;
/** The same box for several lines: rounded, not a pill. */
export const areaCls = "rounded-[16px] " + fieldCls;
export const badCls = "!border-down focus:!border-down";

export function Field({ label, hint, error, children, htmlFor }: { label: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="block min-w-0">
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <label htmlFor={htmlFor} className="label text-ink">
          {label}
        </label>
        {hint && <span className="num text-[11px] text-subtle">{hint}</span>}
      </div>
      {children}
      {error && (
        <p role="alert" className="mt-1.5 text-[12.5px] text-down">
          {error}
        </p>
      )}
    </div>
  );
}

/** A small preset button ("1%", "0.05"). */
export function Preset({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cx(
        "num h-8 rounded-full border px-3 text-[12px] transition",
        active ? "border-accent bg-accent-soft text-accent" : "border-line bg-panel-2 text-muted hover:border-line-2 hover:text-ink",
      )}
    >
      {children}
    </button>
  );
}

/** A percent box with a slider and presets. */
export function PercentControl({
  id,
  label,
  value,
  onChange,
  min = 0,
  max,
  step,
  presets,
  bad,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  min?: number;
  max: number;
  step: number;
  presets: number[];
  bad?: boolean;
}) {
  const n = /^\d*\.?\d{0,2}$/.test(value) && value !== "" ? Number(value) : NaN;
  return (
    <div>
      <div className="flex items-center gap-3">
        <div className="relative w-[108px] shrink-0">
          <input
            id={id}
            className={cx(inputCls, "num pr-8 text-[15px] font-medium", bad && badCls)}
            inputMode="decimal"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder="0"
            aria-label={label}
          />
          <span className="num pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-[13px] text-muted">%</span>
        </div>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={Number.isFinite(n) ? Math.min(n, max) : min}
          onChange={(e) => onChange(e.target.value)}
          className="h-1.5 min-w-0 flex-1 cursor-pointer accent-accent"
          aria-label={label}
        />
      </div>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {presets
          .filter((p) => p <= max)
          .map((p) => (
            <Preset key={p} active={n === p} onClick={() => onChange(String(p))}>
              {p}%
            </Preset>
          ))}
      </div>
    </div>
  );
}

/** A numbered section of the launch form: "02 · Pair". The first one has no rule above it. */
export function Block({ n, title, aside, children, dim, first }: { n: string; title: ReactNode; aside?: ReactNode; children: ReactNode; dim?: boolean; first?: boolean }) {
  return (
    <section className={cx("transition-opacity", !first && "border-t border-line pt-5", dim && "pointer-events-none opacity-50")}>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h3 className="flex items-baseline gap-2.5">
          <span className="num text-[11px] text-accent">{n}</span>
          <span className="label text-ink">{title}</span>
        </h3>
        {aside && <span className="text-right text-[12px] text-subtle">{aside}</span>}
      </div>
      {children}
    </section>
  );
}
