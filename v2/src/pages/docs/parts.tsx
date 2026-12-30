import { Fragment, useCallback, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { explorerUrl } from "@/config/network";
import { cx } from "@/components/ui";
import { useT } from "@/lib/i18n";

// Building blocks of the docs page: prose, lists, callouts, tables, code and contract rows.

export type LinkMap = Record<string, { to: string } | { href: string }>;

const linkCls = "font-medium text-ink underline decoration-line-2 underline-offset-4 hover:decoration-accent hover:text-accent";

/** Inline code: function names, addresses, formulas. */
export function C({ children }: { children: ReactNode }) {
  return <code className="rounded-[5px] border border-line bg-panel-2 px-1.5 py-px font-mono text-[0.86em] text-ink [overflow-wrap:anywhere]">{children}</code>;
}

/**
 * Rich text: translates the string first, then turns **bold**, `code` and [text](key) into JSX.
 * A key in `links` maps to an internal route ({ to }) or an external URL ({ href }).
 */
export function useRich() {
  const t = useT();
  return useCallback(
    (text: string, vars?: Record<string, string | number>, links?: LinkMap): ReactNode =>
      t(text, vars)
        .split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(\w+\))/)
        .map((part, i) => {
          if (part.startsWith("**") && part.endsWith("**")) return <b key={i} className="font-semibold text-ink">{part.slice(2, -2)}</b>;
          if (part.startsWith("`") && part.endsWith("`")) return <C key={i}>{part.slice(1, -1)}</C>;
          const m = /^\[([^\]]+)\]\((\w+)\)$/.exec(part);
          const target = m && links?.[m[2]];
          if (!m || !target) return <Fragment key={i}>{m ? m[1] : part}</Fragment>;
          return "to" in target ? (
            <Link key={i} to={target.to} className={linkCls}>
              {m[1]}
            </Link>
          ) : (
            <a key={i} href={target.href} target="_blank" rel="noreferrer" className={linkCls}>
              {m[1]}
            </a>
          );
        }),
    [t],
  );
}

export function P({ children }: { children: ReactNode }) {
  return <p className="my-3.5 text-[15px] leading-[1.75] text-muted [&_b]:text-ink">{children}</p>;
}

export function Bullets({ items }: { items: ReactNode[] }) {
  return (
    <ul className="my-3.5 space-y-2">
      {items.map((it, i) => (
        <li key={i} className="flex gap-3 text-[15px] leading-[1.7] text-muted">
          <i className="mt-[0.68em] inline-block size-1.5 shrink-0 rotate-45 bg-accent" aria-hidden />
          <span className="min-w-0">{it}</span>
        </li>
      ))}
    </ul>
  );
}

export function Note({ tone = "accent", title, children }: { tone?: "accent" | "warn" | "ink"; title: ReactNode; children: ReactNode }) {
  const box = { accent: "border-accent/35 bg-accent-soft", warn: "border-warn/40 bg-warn/[0.07]", ink: "border-line bg-panel-2" }[tone];
  const head = { accent: "text-accent", warn: "text-warn", ink: "text-ink" }[tone];
  return (
    <div className={cx("my-5 rounded-[12px] border px-5 py-4", box)}>
      <div className={cx("label flex items-center gap-2 text-[10.5px]", head)}>
        <i className={cx("inline-block size-1.5 rotate-45", tone === "warn" ? "bg-warn" : tone === "accent" ? "bg-accent" : "bg-ink")} aria-hidden />
        {title}
      </div>
      <div className="mt-1.5 text-[14.5px] leading-[1.7] text-muted [&_b]:text-ink">{children}</div>
    </div>
  );
}

export function Table({ head, rows, mono = [] }: { head?: ReactNode[]; rows: ReactNode[][]; mono?: number[] }) {
  return (
    <div className="my-5 overflow-x-auto rounded-[12px] border border-line">
      <table className="w-full min-w-[520px] border-collapse text-left text-[13.5px]">
        {head && (
          <thead>
            <tr className="bg-panel-2">
              {head.map((h, i) => (
                <th key={i} className="label px-4 py-2.5 text-[10px] font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className={cx("align-top", (head || i > 0) && "border-t border-line")}>
              {r.map((c, j) => (
                <td key={j} className={cx("px-4 py-2.5 text-muted", mono.includes(j) && "font-mono text-[12.5px] [overflow-wrap:anywhere]", j === 0 && "font-medium text-ink")}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Facts({ items }: { items: [ReactNode, ReactNode][] }) {
  return (
    <dl className="my-5 grid grid-cols-2 gap-px overflow-hidden rounded-[12px] border border-line bg-line sm:grid-cols-3">
      {items.map(([k, v], i) => (
        <div key={i} className="bg-panel px-4 py-3">
          <dt className="label text-[10px]">{k}</dt>
          <dd className="num mt-1 text-[15px] text-ink [overflow-wrap:anywhere]">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Steps({ items }: { items: [string, ReactNode, ReactNode][] }) {
  return (
    <ol className="my-5 grid gap-3 sm:grid-cols-2">
      {items.map(([n, title, body], i) => {
        const last = i === items.length - 1;
        return (
          <li key={n} className={cx("relative overflow-hidden rounded-[12px] border p-4", last ? "frame border-accent/40 bg-accent-soft" : "border-line bg-panel")}>
            <span className={cx("num text-[12px]", last ? "text-accent" : "text-subtle")}>{n}</span>
            <div className="display mt-1.5 text-[15px]">{title}</div>
            <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted">{body}</p>
          </li>
        );
      })}
    </ol>
  );
}

export function CopyButton({ text, className }: { text: string; className?: string }) {
  const t = useT();
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard?.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1400);
      }}
      className={cx(
        "inline-flex h-6 shrink-0 items-center rounded-[6px] border border-line-2 px-2 font-mono text-[10px] uppercase tracking-[0.1em] text-muted transition hover:border-ink hover:text-ink",
        className,
      )}
    >
      {done ? t("Copied") : t("Copy")}
    </button>
  );
}

export function Code({ children, caption = "TypeScript · viem" }: { children: string; caption?: string }) {
  const code = children.trim();
  return (
    <figure className="my-5 overflow-hidden rounded-[12px] border border-line bg-panel-2">
      <figcaption className="flex items-center justify-between gap-3 border-b border-line px-4 py-2">
        <span className="label text-[10px]">{caption}</span>
        <CopyButton text={code} />
      </figcaption>
      <pre className="overflow-x-auto px-4 py-3.5 text-[12.5px] leading-relaxed text-ink no-scrollbar">
        <code className="font-mono">{code}</code>
      </pre>
    </figure>
  );
}

export function ContractRow({ label, address, note }: { label: ReactNode; address?: string | null; note?: ReactNode }) {
  if (!address) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line px-4 py-3 first:border-t-0">
      <div className="min-w-[180px] flex-1">
        <div className="text-[13.5px] font-medium text-ink">{label}</div>
        {note && <div className="text-[12px] text-muted">{note}</div>}
      </div>
      <a href={explorerUrl.address(address)} target="_blank" rel="noreferrer" className="hex break-all text-muted underline decoration-line-2 underline-offset-4 hover:text-accent">
        {address}
      </a>
      <CopyButton text={address} />
    </div>
  );
}
