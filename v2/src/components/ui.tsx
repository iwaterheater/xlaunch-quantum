import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";
import { NATIVE_QUOTE } from "@/config/quotes";
import { thumb } from "@/lib/api";
import { addrHash, fmtPct, shortAddr } from "@/lib/format";
import { useT } from "@/lib/i18n";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

// ---------- Button ----------
type Variant = "primary" | "outline" | "ghost" | "danger";
const variants: Record<Variant, string> = {
  primary: "bg-grad text-grad-ink hover:brightness-110 shadow-[inset_0_1px_0_rgba(255,255,255,0.45),0_10px_28px_-12px_var(--grad-glow)]",
  outline: "border border-line-2 bg-panel text-ink shadow-[inset_0_1px_0_rgba(248,249,248,0.12)] hover:border-accent/60",
  ghost: "text-muted hover:text-ink hover:bg-panel-2",
  danger: "bg-down text-bg hover:brightness-110",
};
const sizes = { sm: "h-8 px-3.5 text-[12.5px]", md: "h-9 px-4 text-[13.5px]", lg: "h-11 px-6 text-[14.5px]" };
const BUTTON = "group inline-flex shrink-0 items-center justify-center gap-2 rounded-full font-semibold tracking-[-0.012em] whitespace-nowrap transition duration-300 active:translate-y-px";

export function Button({
  variant = "primary",
  size = "md",
  className,
  arrow,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: keyof typeof sizes; arrow?: boolean }) {
  return (
    <button
      {...rest}
      className={cx(
        BUTTON,
        "disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none",
        variants[variant],
        sizes[size],
        className,
      )}
    >
      {children}
      {arrow && <span className="transition-transform duration-300 group-hover:translate-x-0.5">→</span>}
    </button>
  );
}

export function ButtonLink({
  to,
  variant = "primary",
  size = "md",
  className,
  arrow,
  children,
}: {
  to: string;
  variant?: Variant;
  size?: keyof typeof sizes;
  className?: string;
  arrow?: boolean;
  children: ReactNode;
}) {
  const external = /^https?:/.test(to);
  const cls = cx(
    BUTTON,
    variants[variant],
    sizes[size],
    className,
  );
  const inner = (
    <>
      {children}
      {arrow && <span className="transition-transform duration-300 group-hover:translate-x-0.5">{external ? "↗" : "→"}</span>}
    </>
  );
  return external ? (
    <a href={to} target="_blank" rel="noreferrer" className={cls}>
      {inner}
    </a>
  ) : (
    <Link to={to} className={cls}>
      {inner}
    </Link>
  );
}

// ---------- Surfaces ----------
export function Panel({
  className,
  frame,
  children,
  as: As = "div",
}: {
  className?: string;
  frame?: boolean;
  children: ReactNode;
  as?: "div" | "section" | "aside";
}) {
  return <As className={cx("panel", frame && "frame", className)}>{children}</As>;
}

/** A mono caption with one lit square of the ground in front. */
export function Eyebrow({ children, className, dot = true }: { children: ReactNode; className?: string; dot?: boolean }) {
  return (
    <div className={cx("label flex items-center gap-2", className)}>
      {dot && <i className="inline-block size-[7px] bg-accent shadow-[0_0_10px_var(--accent)]" />}
      {children}
    </div>
  );
}

export function SectionHead({ eyebrow, title, sub, right }: { eyebrow?: ReactNode; title: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
      <div className="keepout max-w-[720px]">
        {eyebrow && <Eyebrow className="mb-2.5">{eyebrow}</Eyebrow>}
        <h2 className="display text-[24px] md:text-[30px]">{title}</h2>
        {sub && <p className="mt-1.5 text-[14px] text-muted">{sub}</p>}
      </div>
      {right}
    </div>
  );
}

export function Badge({
  tone = "muted",
  children,
  className,
}: {
  tone?: "muted" | "accent" | "gold" | "up" | "down" | "warn";
  children: ReactNode;
  className?: string;
}) {
  const tones = {
    muted: "border-line-2 text-muted",
    accent: "border-accent/40 text-accent bg-accent-soft",
    gold: "border-gold/40 text-gold bg-gold-soft",
    up: "border-up/40 text-up",
    down: "border-down/40 text-down",
    warn: "border-warn/40 text-warn",
  };
  return (
    <span
      className={cx(
        "inline-flex h-[22px] items-center gap-1 rounded-[6px] border px-2 font-mono text-[10px] font-medium uppercase tracking-[0.1em]",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Where a coin stands: graduated, on its curve (dividend coins), or trading in its pool. */
export function StateBadge({ graduated, venue }: { graduated: boolean | number; venue?: string }) {
  const t = useT();
  return graduated ? <Badge tone="gold">{t("Graduated")}</Badge> : <Badge tone="accent">{venue === "curve" ? t("On the curve") : t("In pool")}</Badge>;
}

export function Delta({ value, className }: { value: number | null | undefined; className?: string }) {
  if (value == null || !isFinite(value)) return <span className={cx("num text-subtle", className)}>—</span>;
  return <span className={cx("num", value > 0 ? "text-up" : value < 0 ? "text-down" : "text-muted", className)}>{fmtPct(value)}</span>;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("skeleton", className)} />;
}

export function Empty({ title, sub, action }: { title: ReactNode; sub?: ReactNode; action?: ReactNode }) {
  return (
    <div className="bg-lattice flex flex-col items-center justify-center rounded-[14px] border border-dashed border-line-2 px-6 py-14 text-center">
      <PixelGlyph seed={7} size={40} className="mb-4 opacity-70" />
      <div className="display text-[16px]">{title}</div>
      {sub && <p className="mt-1.5 max-w-[380px] text-[13px] text-muted">{sub}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

// ---------- Tabs (segmented) ----------
export function Tabs<T extends string>({
  value,
  onChange,
  items,
  className,
  size = "md",
}: {
  value: T;
  onChange: (v: T) => void;
  items: { value: T; label: ReactNode }[];
  className?: string;
  size?: "sm" | "md";
}) {
  // a row that scrolls sideways (a phone) opens with the chosen one in sight
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const on = row.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    let box = row.current?.parentElement ?? null;
    if (row.current && row.current.scrollWidth > row.current.clientWidth + 1) box = row.current;
    if (!on || !box || box.scrollWidth <= box.clientWidth + 1) return;
    const a = on.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    if (a.left < b.left || a.right > b.right) box.scrollLeft += a.left - b.left - (b.width - a.width) / 2;
  }, [value, items.length]);
  return (
    <div ref={row} role="tablist" className={cx("inline-flex items-center gap-0.5 rounded-full border border-line bg-panel-2 p-0.5", className)}>
      {items.map((it) => (
        <button
          key={it.value}
          role="tab"
          aria-selected={value === it.value}
          onClick={() => onChange(it.value)}
          className={cx(
            "rounded-full font-medium tracking-[-0.01em] whitespace-nowrap transition duration-200",
            size === "sm" ? "h-7 px-2.5 text-[12px]" : "h-8 px-3.5 text-[13px]",
            // dark, not white: the labels carry logos with white in them
            value === it.value ? "bg-accent-soft text-accent shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--accent)_38%,transparent)]" : "text-muted hover:text-ink",
          )}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

// ---------- Identity ----------
/** A picture for an address that has none: a mirrored pattern of the ground's squares, its own for every address. */
export function PixelGlyph({ seed, size = 40, className }: { seed: number | string; size?: number; className?: string }) {
  const h = typeof seed === "number" ? Math.imul(seed + 1, 2654435761) >>> 0 : addrHash(seed);
  const on = (x: number, y: number) => {
    const m = x > 2 ? 4 - x : x;
    return (Math.imul(h ^ (y * 3 + m + 1), 2246822519) >>> 13) % 100 < 56;
  };
  const cells = [];
  for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) if (on(x, y)) cells.push([x, y] as const);
  return (
    <svg viewBox="0 0 40 40" width={size} height={size} className={className} aria-hidden>
      {cells.map(([x, y]) => {
        const lit = (Math.imul(h ^ (y * 7 + (x > 2 ? 4 - x : x) * 13), 3266489917) >>> 11) % 100 < 34;
        return <rect key={`${x}${y}`} x={5.5 + x * 6} y={5.5 + y * 6} width="5" height="5" rx="0.6" fill={lit ? "var(--accent)" : "var(--ink)"} fillOpacity={lit ? 0.95 : 0.34} />;
      })}
    </svg>
  );
}

export function TokenImage({
  src,
  address,
  size = 40,
  className,
  rounded = "rounded-[10px]",
  noReferrer,
}: {
  src?: string;
  address: string;
  size?: number;
  className?: string;
  rounded?: string;
  noReferrer?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const ok = src && !failed;
  return (
    <span
      className={cx("relative inline-flex shrink-0 items-center justify-center overflow-hidden border border-line bg-panel-2", rounded, className)}
      style={{ width: size, height: size }}
    >
      {ok ? (
        <img
          src={thumb(src, size * 2)}
          alt=""
          loading="lazy"
          referrerPolicy={noReferrer ? "no-referrer" : undefined}
          className="size-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <PixelGlyph seed={address} size={Math.round(size * 0.8)} />
      )}
    </span>
  );
}

export function Avatar({ src, address, size = 28, className, noReferrer }: { src?: string | null; address: string; size?: number; className?: string; noReferrer?: boolean }) {
  return <TokenImage src={src ?? undefined} address={address} size={size} rounded="rounded-full" className={className} noReferrer={noReferrer} />;
}

/** Profile name or short address, linking to the profile. */
export function Who({
  address,
  name,
  avatar,
  className,
  size = 22,
}: {
  address: string;
  name?: string | null;
  avatar?: string | null;
  className?: string;
  size?: number;
}) {
  return (
    <Link to={`/profile/${address.toLowerCase()}`} className={cx("inline-flex min-w-0 items-center gap-2 hover:text-accent", className)}>
      <Avatar src={avatar} address={address} size={size} />
      <span className={cx("truncate", name ? "" : "hex text-[12px] text-muted")}>{name || shortAddr(address)}</span>
    </Link>
  );
}

export function Copy({ text, children, className }: { text: string; children?: ReactNode; className?: string }) {
  const [done, setDone] = useState(false);
  const t = useT();
  return (
    <button
      type="button"
      className={cx("inline-flex items-center gap-1.5 hex hover:text-ink", className)}
      onClick={() => {
        navigator.clipboard?.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1200);
      }}
      title={t("Copy")}
    >
      {children ?? shortAddr(text)}
      <span className="text-[10px]">{done ? "✓" : "⧉"}</span>
    </button>
  );
}

// ---------- Progress to graduation: the ground's squares filling up, lime turning gold at the end ----------
export function CurveProgress({ value, cells = 24, className, showLabel }: { value: number; cells?: number; className?: string; showLabel?: boolean }) {
  const lit = Math.round(value * cells);
  return (
    <div className={cx("flex items-center gap-2", className)}>
      <div className="flex flex-1 gap-[2px]" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}>
        {Array.from({ length: cells }, (_, i) => (
          <i
            key={i}
            className={cx("h-[7px] flex-1 rounded-[1.5px] transition-colors duration-500", i >= lit && "bg-line-2")}
            style={i < lit ? { background: value >= 1 ? "var(--gold)" : `color-mix(in oklab, var(--gold) ${Math.max(0, Math.round(((i / cells) * 1.5 - 0.5) * 100))}%, var(--accent))` } : undefined}
          />
        ))}
      </div>
      {showLabel && <span className="num w-10 text-right text-[11px] text-muted">{Math.round(value * 100)}%</span>}
    </div>
  );
}

// ---------- Modal ----------
/** The open dialogs, the topmost last: Escape closes only that one. */
const dialogs: object[] = [];

export function Modal({
  open,
  onClose,
  title,
  children,
  width = 440,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  width?: number;
}) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const me = {};
    dialogs.push(me);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && dialogs.at(-1) === me && close.current();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    const before = document.activeElement as HTMLElement | null;
    document.body.style.overflow = "hidden";
    // a field that asked for the focus keeps it
    if (!ref.current?.contains(before)) ref.current?.focus();
    return () => {
      dialogs.splice(dialogs.indexOf(me), 1);
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, [open]);
  if (!open) return null;
  // Out of the block it was opened from: a panel's own layer would leave it under the page's other blocks.
  return createPortal(
    <div className="fixed inset-0 z-[80] overflow-y-auto" role="dialog" aria-modal="true">
      <div className="fixed inset-0 bg-black/55 backdrop-blur-sm" onClick={onClose} />
      <div className="pointer-events-none relative flex min-h-full items-center justify-center p-4">
        <div ref={ref} tabIndex={-1} className="panel frame rise pointer-events-auto relative w-full outline-none" style={{ maxWidth: width }}>
          <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
            <div className="label text-ink">{title}</div>
            <button type="button" onClick={onClose} className="grid size-7 place-items-center rounded-md text-muted hover:bg-panel-2 hover:text-ink" aria-label={t("Close")}>
              ✕
            </button>
          </div>
          <div className="p-5">{children}</div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// ---------- Sparkline ----------
export function Sparkline({
  values,
  className,
  height = 40,
  tone,
}: {
  values: number[];
  className?: string;
  height?: number;
  tone?: "up" | "down" | "accent";
}) {
  const uid = useId();
  if (values.length < 2) return <div className={className} style={{ height }} />;
  const w = 200;
  const min = Math.min(...values),
    max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, height - 3 - ((v - min) / span) * (height - 6)]);
  const d = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
  const col = tone === "down" ? "var(--down)" : tone === "up" ? "var(--up)" : "var(--accent)";
  const id = "sg" + uid.replace(/[^a-zA-Z0-9_-]/g, "");
  return (
    <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className={className} style={{ height }} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={col} stopOpacity="0.28" />
          <stop offset="1" stopColor={col} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${d} L${w} ${height} L0 ${height} Z`} fill={`url(#${id})`} />
      <path d={d} fill="none" stroke={col} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** A labelled figure: small mono label above a big tabular number. */
export function Stat({ label, value, sub, className }: { label: ReactNode; value: ReactNode; sub?: ReactNode; className?: string }) {
  return (
    <div className={cx("border-t border-line-2 pt-2.5", className)}>
      <div className="label text-[10px]">{label}</div>
      <div className="num mt-1 text-[20px] leading-tight">{value}</div>
      {sub && <div className="mt-0.5 text-[11.5px] text-muted">{sub}</div>}
    </div>
  );
}

/** OKB, the coin the network runs on. */
export const CoinIcon = ({ className }: { className?: string }) => <QuoteIcon quote={NATIVE_QUOTE} className={className} />;

/** A pair's coin: its logo (public/pairs/), round, sized like CoinIcon. */
export const QuoteIcon = ({ quote, className = "size-4" }: { quote: { symbol: string; logo: string }; className?: string }) =>
  quote.logo ? (
    <img src={quote.logo} alt={quote.symbol} draggable={false} decoding="async" className={cx("shrink-0 rounded-full object-cover", className)} />
  ) : (
    <span aria-label={quote.symbol} className={cx("inline-grid shrink-0 place-items-center rounded-full bg-line-2 text-[0.6em] font-semibold text-ink", className)}>
      {quote.symbol.slice(0, 1)}
    </span>
  );
