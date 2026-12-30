import { Link } from "react-router";
import { cleanSymbol, progressOf, ShieldIcon } from "@/components/token";
import { CurveProgress, cx, Delta, QuoteIcon, Skeleton, Sparkline, StateBadge, TokenImage } from "@/components/ui";
import { useMoney } from "@/lib/api";
import { addrHash, ago, fmtInt, fmtPrice, period } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { tokenQuote } from "@/lib/quote";
import type { Token } from "@/lib/types";

// The table view of the board: rank, token, 24h chart, price, market cap, volume, 1h and 24h change, holders, the way
// to graduation and age. Columns drop away as the screen narrows.

const COLS =
  "grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[26px_minmax(0,2fr)_88px_1fr_1fr_.7fr_112px] lg:grid-cols-[30px_minmax(0,2.1fr)_96px_.9fr_1fr_1fr_.6fr_.6fr_.6fr_120px_.45fr]";

/**
 * The shared Sparkline names its gradient after the first value, so tokens with similar prices share one id and
 * can pick up each other's color. Scaling the series (the drawn shape doesn't change) gives each token its own id.
 */
function sparkOf(tk: Token): number[] {
  const v = tk.spark ?? [];
  if (v.length < 2 || !(v[0] > 0)) return v;
  const k = (1 + (addrHash(tk.address) % 999_983)) / 1e6 / v[0];
  return v.map((x) => x * k);
}

export function TokenTable({ tokens, first, onHover }: { tokens: Token[]; first: number; onHover?: (address: string) => void }) {
  const t = useT();
  const money = useMoney();
  const h = "label text-[10px]";
  return (
    <div className="panel overflow-hidden px-2 sm:px-3">
      <div className={cx("hidden items-center gap-3 px-2 pt-3 pb-2.5 md:grid lg:gap-4", COLS)}>
        <span className={h}>#</span>
        <span className={h}>{t("Token")}</span>
        <span className={h}>{t("Chart")}</span>
        <span className={cx(h, "hidden text-right lg:block")}>{t("Price")}</span>
        <span className={cx(h, "text-right")}>{t("Mcap")}</span>
        <span className={cx(h, "text-right")}>{t("Vol 24h")}</span>
        <span className={cx(h, "hidden text-right lg:block")}>1h</span>
        <span className={cx(h, "text-right")}>{period("24h")}</span>
        <span className={cx(h, "hidden text-right lg:block")}>{t("Holders")}</span>
        <span className={cx(h, "text-right")}>{t("To graduation")}</span>
        <span className={cx(h, "hidden text-right lg:block")}>{t("Age")}</span>
      </div>
      {tokens.map((tk, i) => {
        const spark = sparkOf(tk);
        const rising = (tk.change24h ?? (spark.length > 1 ? spark[spark.length - 1] - spark[0] : 0)) >= 0;
        const p = progressOf(tk);
        return (
          <Link
            key={tk.address}
            to={`/token/${tk.address}`}
            onPointerEnter={() => onHover?.(tk.address)}
            onFocus={() => onHover?.(tk.address)}
            className={cx("grid items-center gap-3 border-t border-line px-2 py-2.5 transition-colors hover:bg-panel-2 lg:gap-4", COLS)}
          >
            <span className="num hidden text-[12px] text-subtle md:block">{first + i}</span>
            <span className="flex min-w-0 items-center gap-3">
              <TokenImage src={tk.image} address={tk.address} size={38} />
              <span className="min-w-0">
                <span className="flex items-center gap-2">
                  <span translate="no" className="truncate text-[14px] font-semibold">
                    {cleanSymbol(tk.symbol)}
                  </span>
                  <QuoteIcon quote={tokenQuote(tk)} className="size-3.5" />
                  {tk.quantum ? <ShieldIcon className="size-3.5 shrink-0 text-accent" /> : null}
                  {tk.kind === "tax" ? <span className="rounded-[4px] bg-accent-soft px-1 text-[10px] font-medium text-accent">{t("Dividends")}</span> : null}
                </span>
                <span className="block truncate text-[12px] text-muted">
                  {tk.name}
                  <span className="text-subtle md:hidden"> · {ago(tk.created_at)}</span>
                </span>
              </span>
            </span>
            <span className="hidden md:block">
              <Sparkline values={spark} height={30} tone={rising ? "up" : "down"} className="w-full" />
            </span>
            <span className="num hidden text-right text-[13px] lg:block">{fmtPrice(tk.price)}</span>
            <span className="text-right">
              <span className="num block text-[13.5px] font-medium">{money(tk.mcap)}</span>
              <Delta value={tk.change24h} className="block text-[11.5px] md:hidden" />
            </span>
            <span className="num hidden text-right text-[13px] text-muted md:block">{money(tk.volume24h ?? 0)}</span>
            <Delta value={tk.change1h} className="hidden text-right text-[12.5px] lg:block" />
            <Delta value={tk.change24h} className="hidden text-right text-[12.5px] md:block" />
            <span className="num hidden text-right text-[13px] text-muted lg:block">{fmtInt(tk.holders ?? 0)}</span>
            <span className="hidden min-w-0 md:block">
              {tk.graduated ? (
                <span className="flex justify-end">
                  <StateBadge graduated />
                </span>
              ) : (
                <CurveProgress value={p} cells={12} showLabel />
              )}
            </span>
            <span className="num hidden text-right text-[12px] text-subtle lg:block">{ago(tk.created_at)}</span>
          </Link>
        );
      })}
    </div>
  );
}

export function TokenTableSkeleton({ rows = 10 }: { rows?: number }) {
  return (
    <div className="panel px-3 py-2">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 border-t border-line py-2.5 first:border-t-0">
          <Skeleton className="size-[38px] shrink-0" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-3 w-40 max-w-full" />
          </div>
          <Skeleton className="hidden h-6 w-24 md:block" />
          <Skeleton className="h-4 w-16" />
          <Skeleton className="hidden h-4 w-28 lg:block" />
        </div>
      ))}
    </div>
  );
}
