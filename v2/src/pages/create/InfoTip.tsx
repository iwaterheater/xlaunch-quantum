import { useEffect, useId, useRef, useState, type ReactNode } from "react";

// A small ⓘ that shows a longer explanation: on hover with a mouse, on tap on a touch screen, on keyboard focus.
// It may sit inside a <label>: a tap on it doesn't pick the label's choice. The bubble opens above it.

export function InfoTip({ text, label }: { text: ReactNode; label: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <span
      ref={box}
      className="relative inline-flex"
      onPointerEnter={(e) => e.pointerType === "mouse" && setOpen(true)}
      onPointerLeave={(e) => e.pointerType === "mouse" && setOpen(false)}
    >
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onClick={(e) => {
          // not the label's click: the choice stays as it is
          e.preventDefault();
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        className="grid size-[15px] place-items-center rounded-full border border-line-2 font-mono text-[9px] leading-none font-semibold text-muted transition hover:border-accent/60 hover:text-ink"
      >
        i
      </button>
      {open && (
        <span
          role="tooltip"
          id={id}
          className="absolute bottom-full -left-2 z-30 mb-2 block w-[min(280px,calc(100vw-64px))] rounded-[10px] border border-line-2 bg-panel px-3 py-2 text-[12px] leading-snug font-normal text-muted shadow-[0_12px_32px_-12px_rgba(0,0,0,0.6)]"
        >
          {text}
        </span>
      )}
    </span>
  );
}
