import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cx } from "@/components/ui";
import { NETWORK } from "@/config/network";
import { useMoney } from "@/lib/api";
import { ago, fullDateTime, isOld } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { okbStr, positionUnit, signedWith } from "./lib";

// Small pieces shared by the token page's panels.

// A clock that ticks every 10 s, so "12s ago" labels stay true without each row keeping a timer.
let now = Date.now() / 1000;
const clockSubs = new Set<() => void>();
setInterval(() => {
  now = Date.now() / 1000;
  clockSubs.forEach((f) => f());
}, 10_000);
export const useNow = () =>
  useSyncExternalStore(
    (f) => (clockSubs.add(f), () => clockSubs.delete(f)),
    () => now,
  );

/** The time now, every second, while `active`: for a countdown. */
export function useSeconds(active: boolean): number {
  const [at, setAt] = useState(() => Date.now() / 1000);
  useEffect(() => {
    if (!active) return;
    const tick = () => setAt(Date.now() / 1000);
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [active]);
  return at;
}

/** "12s", "4m", "3h", or a date after a month: refreshes on its own. `suffix` says "12s ago". */
export function Ago({ ts, className, suffix }: { ts: number; className?: string; suffix?: boolean }) {
  const t = useT();
  const n = useNow();
  const s = ago(ts, Math.max(n, Date.now() / 1000));
  return (
    <span className={cx("num", className)} title={fullDateTime(ts)}>
      {suffix && !isOld(ts) ? t("{t} ago", { t: s }) : s}
    </span>
  );
}

/** Table-head toggle between newest and oldest first. */
export function SortToggle({ newest, onChange, label }: { newest: boolean; onChange: (v: boolean) => void; label?: string }) {
  const t = useT();
  return (
    <button type="button" onClick={() => onChange(!newest)} className="label inline-flex items-center gap-1 text-[10px] whitespace-nowrap hover:text-ink" title={newest ? t("Newest first") : t("Oldest first")}>
      {label ?? t("Time")} <span aria-hidden>{newest ? "↓" : "↑"}</span>
    </button>
  );
}

export function Switch({ on, onClick, label }: { on: boolean; onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onClick}
      className={cx("relative h-[22px] w-[38px] shrink-0 rounded-full border transition-colors", on ? "border-accent bg-accent/30" : "border-line-2 bg-panel-2")}
    >
      <span className={cx("absolute top-[2px] size-4 rounded-full transition-all", on ? "left-[18px] bg-accent" : "left-[2px] bg-subtle")} />
    </button>
  );
}

/** A labelled row: muted key on the left, value on the right. */
export function KV({ k, v, className, tone }: { k: ReactNode; v: ReactNode; className?: string; tone?: string }) {
  return (
    <div className={cx("flex items-start justify-between gap-3", className)}>
      <dt className="shrink-0 text-muted">{k}</dt>
      <dd className={cx("num min-w-0 text-right break-all", tone ?? "text-ink")}>{v}</dd>
    </div>
  );
}

/** A small figure tile. */
export function Fig({ k, v, sub, tone, bar }: { k: ReactNode; v: ReactNode; sub?: ReactNode; tone?: string; bar?: number }) {
  return (
    <div className="min-w-0 rounded-[10px] border border-line bg-panel-2 px-3 py-2.5">
      <div className="label truncate text-[9.5px]">{k}</div>
      <div className={cx("num mt-1 truncate text-[14px]", tone ?? "text-ink")}>{v}</div>
      {bar !== undefined && (
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-line-2">
          <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, bar)}%` }} />
        </div>
      )}
      {sub && <div className="num mt-0.5 text-[11px] leading-snug break-words text-muted">{sub}</div>}
    </div>
  );
}

/** A side sheet: from the right on wide screens, from the bottom on phones. Closes on Escape or the backdrop. */
export function Sheet({ onClose, children, label }: { onClose: () => void; children: ReactNode; label: string }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", key);
    ref.current?.focus();
    return () => document.removeEventListener("keydown", key);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[80]" role="dialog" aria-modal="true" aria-label={label}>
      <div className="absolute inset-0 bg-black/45 backdrop-blur-[2px]" onClick={onClose} />
      <aside
        ref={ref}
        tabIndex={-1}
        className="panel frame rise absolute inset-x-0 bottom-0 flex max-h-[88vh] flex-col overflow-hidden rounded-b-none outline-none sm:inset-x-auto sm:top-[76px] sm:right-4 sm:bottom-14 sm:max-h-none sm:w-[460px] sm:rounded-[14px]"
      >
        {children}
      </aside>
    </div>,
    document.body,
  );
}

/** A popover that opens on hover or keyboard focus, for the header's burned / tax breakdowns. */
export function HoverInfo({ trigger, children, align = "left", width = 260 }: { trigger: ReactNode; children: ReactNode; align?: "left" | "right"; width?: number }) {
  const [open, setOpen] = useState(false);
  // moved sideways as far as it takes to stay in the window (a phone)
  const root = useRef<HTMLSpanElement>(null);
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    const at = open && root.current?.getBoundingClientRect();
    if (!at) return;
    const wide = document.documentElement.clientWidth;
    const w = Math.min(width, wide - 24);
    const left = align === "right" ? at.right - w : at.left;
    setShift(Math.max(12, Math.min(left, wide - 12 - w)) - left);
  }, [open, align, width]);
  return (
    <span ref={root} className="group relative inline-flex" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}>
      <button type="button" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="inline-flex text-left">
        {trigger}
      </button>
      <span
        className={cx("absolute top-full z-30 max-w-[calc(100vw-24px)] pt-2 transition-opacity duration-200", align === "right" ? "right-0" : "left-0", open ? "visible opacity-100" : "invisible opacity-0")}
        style={{ width, transform: shift ? `translateX(${shift}px)` : undefined }}
      >
        <span className="panel block p-3.5 text-[12.5px] shadow-[var(--shadow)]">{children}</span>
      </span>
    </span>
  );
}

/** Formats position figures in the unit the viewer picked (dollars or OKB). */
export function usePositionMoney() {
  const unit = positionUnit.use();
  const money = useMoney();
  const amount = (x: number) => (unit === "okb" ? okbStr(x) : money(x));
  return { unit, amount, signed: (x: number) => signedWith(amount, x) };
}

export function UnitToggle() {
  const unit = positionUnit.use();
  return (
    <div className="inline-flex rounded-full border border-line bg-panel-2 p-0.5">
      {(["usd", "okb"] as const).map((u) => (
        <button
          key={u}
          type="button"
          onClick={() => positionUnit.set(u)}
          className={cx("rounded-full px-2 py-0.5 font-mono text-[10.5px] tracking-[0.08em] uppercase transition", unit === u ? "bg-panel text-ink shadow-[0_0_0_1px_var(--line-2)]" : "text-muted hover:text-ink")}
        >
          {u === "usd" ? "USD" : NETWORK.symbol}
        </button>
      ))}
    </div>
  );
}

/** A soft panel message with an optional action: login prompts, empty lists. */
export function Note({ children, action, className }: { children: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cx("flex flex-col items-center gap-3 rounded-[12px] border border-dashed border-line-2 px-6 py-10 text-center", className)}>
      <div className="max-w-[400px] text-[13.5px] text-muted">{children}</div>
      {action}
    </div>
  );
}

export const thBase = "label text-[10px]";
