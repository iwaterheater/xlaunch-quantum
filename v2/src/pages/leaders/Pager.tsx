import { cx } from "@/components/ui";
import { useT } from "@/lib/i18n";

/** Page numbers around the current one, plus first and last: ‹ 1 … 4 5 6 … 20 › */
export function Pager({ page, pages, onChange, className }: { page: number; pages: number; onChange: (p: number) => void; className?: string }) {
  const t = useT();
  if (pages <= 1) return null;
  const list = [...new Set([0, page - 1, page, page + 1, pages - 1])].filter((p) => p >= 0 && p < pages).sort((a, b) => a - b);
  const go = (p: number) => {
    onChange(p);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const cell = "num grid h-9 min-w-9 place-items-center rounded-full px-2 text-[12.5px] transition disabled:opacity-35";
  return (
    <nav className={cx("flex items-center justify-center gap-1 py-2", className)} aria-label={t("Pages")}>
      <button type="button" onClick={() => go(page - 1)} disabled={page === 0} aria-label={t("Previous page")} className={cx(cell, "text-muted enabled:hover:bg-panel-2 enabled:hover:text-ink")}>
        ‹
      </button>
      {list.map((p, i) => (
        <span key={p} className="flex items-center gap-1">
          {i > 0 && p - list[i - 1] > 1 && <span className="px-1 text-subtle">…</span>}
          <button
            type="button"
            onClick={() => go(p)}
            aria-current={p === page ? "page" : undefined}
            className={cx(cell, p === page ? "border border-accent/50 bg-accent-soft text-accent" : "text-muted hover:bg-panel-2 hover:text-ink")}
          >
            {p + 1}
          </button>
        </span>
      ))}
      <button type="button" onClick={() => go(page + 1)} disabled={page >= pages - 1} aria-label={t("Next page")} className={cx(cell, "text-muted enabled:hover:bg-panel-2 enabled:hover:text-ink")}>
        ›
      </button>
    </nav>
  );
}
