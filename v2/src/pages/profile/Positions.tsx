import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { cleanSymbol } from "@/components/token";
import { cx, Empty, TokenImage } from "@/components/ui";
import type { ComponentProps } from "react";
import { useMoney } from "@/lib/api";
import { ago, duration, fmtNum } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { pnlTone, signedMoney } from "../leaders/Podium";
import type { UserPosition } from "@/lib/types";

// Per-token positions: what went in, what came out, what is still held, and the PnL of each part.
// Sortable like the old table; on phones each position folds into a two-line row.

const now = () => Date.now() / 1000;
const heldFor = (p: UserPosition) => (p.firstBuy ? (p.open ? now() : p.lastTrade || p.firstBuy) - p.firstBuy : 0);
const openCost = (p: UserPosition) => p.value - p.unrealized;
const soldCost = (p: UserPosition) => p.received - p.realized;
const avgExitMcap = (p: UserPosition) => (p.avgEntryMcap && p.sold && p.bought && p.spent ? (p.avgEntryMcap * (p.received / p.sold)) / (p.spent / p.bought) : 0);
const pctOf = (v: number, base: number) => (base > 0 ? `${v >= 0 ? "+" : ""}${((v / base) * 100).toFixed(1)}%` : "");

type Key = "last" | "unrealized" | "realized" | "pnl" | "value" | "held" | "spent" | "received";
const by: Record<Key, (p: UserPosition) => number> = {
  last: (p) => p.lastTrade ?? 0,
  unrealized: (p) => p.unrealized,
  realized: (p) => p.realized,
  pnl: (p) => p.pnl,
  value: (p) => p.value,
  held: heldFor,
  spent: (p) => p.spent,
  received: (p) => p.received,
};

const grid = "grid grid-cols-[minmax(0,1.5fr)_1fr_1fr_1fr_1fr_.75fr_1fr_1fr] items-center gap-3";

export function PositionsTable({ rows, empty }: { rows: UserPosition[]; empty: string }) {
  const t = useT();
  const money = useMoney();
  const [sort, setSort] = useState<{ key: Key; down: boolean }>({ key: "last", down: true });
  if (!rows.length) return <PadEmpty title={empty} />;
  const list = [...rows].sort((a, b) => (sort.down ? by[sort.key](b) - by[sort.key](a) : by[sort.key](a) - by[sort.key](b)));
  const sm = (v: number) => signedMoney(money, v);

  const head = (key: Key, label: string, right = true) => (
    <button
      type="button"
      onClick={() => setSort((s) => ({ key, down: s.key === key ? !s.down : true }))}
      className={cx("inline-flex items-center gap-1 whitespace-nowrap uppercase transition hover:text-ink", right && "justify-self-end", sort.key === key && "text-ink")}
    >
      {label}
      <SortArrows active={sort.key === key} down={sort.down} />
    </button>
  );
  const labels: Record<Key, string> = {
    last: t("Last active"),
    unrealized: t("Unrealized"),
    realized: t("Realized"),
    pnl: t("Total PnL"),
    value: t("Balance"),
    held: t("Held"),
    spent: t("Bought · avg"),
    received: t("Sold · avg"),
  };

  return (
    <>
      {/* phones: sort picker + folded rows */}
      <div className="md:hidden">
        <label className="flex items-center justify-between gap-3 px-4 pb-2">
          <span className="label text-[10px]">{t("Sort by")}</span>
          <select
            value={`${sort.key}:${sort.down ? "d" : "a"}`}
            onChange={(e) => {
              const [k, d] = e.target.value.split(":");
              setSort({ key: k as Key, down: d === "d" });
            }}
            className="h-8 rounded-full border border-line bg-panel-2 px-2 font-mono text-[11px] tracking-[0.06em] text-ink uppercase outline-none"
          >
            {(Object.keys(labels) as Key[]).flatMap((k) => [
              <option key={k + "d"} value={`${k}:d`}>
                {labels[k]} ↓
              </option>,
              <option key={k + "a"} value={`${k}:a`}>
                {labels[k]} ↑
              </option>,
            ])}
          </select>
        </label>
        {list.map((p) => (
          <Link key={p.address} to={`/token/${p.address}`} className="flex items-center gap-3 border-t border-line px-4 py-3 hover:bg-panel-2">
            <TokenImage src={p.image} address={p.address} size={36} />
            <span className="min-w-0 flex-1">
              <span translate="no" className="block truncate text-[14px] font-semibold">
                {cleanSymbol(p.symbol)}
              </span>
              <span className="num block truncate text-[11.5px] text-muted">
                {p.open ? money(p.value) : t("Sold all")} · {p.lastTrade ? ago(p.lastTrade) : "—"}
              </span>
            </span>
            <span className="text-right">
              <span className={cx("num block text-[13.5px] font-medium", pnlTone(p.pnl))}>{p.spent ? sm(p.pnl) : "—"}</span>
              {p.spent ? <span className={cx("num block text-[11px]", pnlTone(p.pnl))}>{`${p.pnlPct >= 0 ? "+" : ""}${p.pnlPct.toFixed(1)}%`}</span> : null}
            </span>
          </Link>
        ))}
      </div>

      {/* tablets and up: the full table */}
      <div className="hidden overflow-x-auto md:block">
        <div className="min-w-[860px] px-2 pb-2">
          <div className={cx(grid, "label px-3 pt-2 pb-2 text-[10px]")}>
            <span className="flex items-center gap-1.5">
              {t("Token")} <span className="text-subtle">/</span> {head("last", labels.last, false)}
            </span>
            {head("unrealized", labels.unrealized)}
            {head("realized", labels.realized)}
            {head("pnl", labels.pnl)}
            {head("value", labels.value)}
            {head("held", labels.held)}
            {head("spent", labels.spent)}
            {head("received", labels.received)}
          </div>
          {list.map((p) => {
            const exit = avgExitMcap(p);
            return (
              <Link key={p.address} to={`/token/${p.address}`} className={cx(grid, "rounded-[10px] border-t border-line px-3 py-3 transition-colors hover:bg-panel-2")}>
                <span className="flex min-w-0 items-center gap-3">
                  <TokenImage src={p.image} address={p.address} size={38} />
                  <span className="min-w-0">
                    <span translate="no" className="block truncate text-[14px] font-semibold">
                      {cleanSymbol(p.symbol)}
                    </span>
                    <span className="block truncate text-[12px] text-muted">
                      {p.name}
                      {p.lastTrade ? <span className="num text-up"> · {ago(p.lastTrade)}</span> : null}
                    </span>
                  </span>
                </span>
                <Cell>
                  {p.open ? (
                    <>
                      <span className={cx("block font-medium", pnlTone(p.unrealized))}>{sm(p.unrealized)}</span>
                      <span className={cx("block text-[11.5px]", pnlTone(p.unrealized))}>{pctOf(p.unrealized, openCost(p))}</span>
                    </>
                  ) : (
                    <span className="text-down">{t("Sold all")}</span>
                  )}
                </Cell>
                <Cell>
                  {p.received ? (
                    <>
                      <span className={cx("block font-medium", pnlTone(p.realized))}>{sm(p.realized)}</span>
                      <span className={cx("block text-[11.5px]", pnlTone(p.realized))}>{pctOf(p.realized, soldCost(p))}</span>
                    </>
                  ) : (
                    <span className="text-up">{t("Holding")}</span>
                  )}
                </Cell>
                <Cell>
                  <span className={cx("block font-semibold", pnlTone(p.pnl))}>{p.spent ? sm(p.pnl) : "—"}</span>
                  {p.spent ? <span className={cx("block text-[11.5px]", pnlTone(p.pnl))}>{`${p.pnlPct >= 0 ? "+" : ""}${p.pnlPct.toFixed(1)}%`}</span> : null}
                </Cell>
                <Cell>
                  <span className="block font-medium">{money(p.value)}</span>
                  <span className="block text-[11.5px] text-muted">{fmtNum(p.balance)}</span>
                </Cell>
                <Cell className="text-muted">{p.firstBuy ? duration(heldFor(p)) : "—"}</Cell>
                <Cell>
                  <span className="block font-medium">{money(p.spent)}</span>
                  <span className="block text-[11.5px] text-muted">{p.avgEntryMcap ? money(p.avgEntryMcap) : "—"}</span>
                </Cell>
                <Cell>
                  <span className="block font-medium">{money(p.received)}</span>
                  <span className="block text-[11.5px] text-muted">{exit ? money(exit) : "—"}</span>
                </Cell>
              </Link>
            );
          })}
        </div>
      </div>
    </>
  );
}

function Cell({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cx("num text-right text-[13px]", className)}>{children}</span>;
}

export function SortArrows({ active, down }: { active: boolean; down: boolean }) {
  return (
    <svg viewBox="0 0 12 12" className="size-3" aria-hidden>
      <path d="M6 1.5 9 5H3Z" fill="currentColor" opacity={active && !down ? 1 : 0.3} />
      <path d="M6 10.5 3 7h6Z" fill="currentColor" opacity={active && down ? 1 : 0.3} />
    </svg>
  );
}

/** "Newest first / oldest first" toggle used on the activity and created lists. */
export function TimeToggle({ newest, onChange, label }: { newest: boolean; onChange: (v: boolean) => void; label: string }) {
  const t = useT();
  return (
    <button type="button" onClick={() => onChange(!newest)} title={newest ? t("Newest first") : t("Oldest first")} className="label inline-flex items-center gap-1 text-[10px] hover:text-ink">
      {label}
      <SortArrows active down={newest} />
    </button>
  );
}

/** An empty state with the tab panel's side padding. */
export function PadEmpty(props: ComponentProps<typeof Empty>) {
  return (
    <div className="px-4 pb-4 sm:px-5">
      <Empty {...props} />
    </div>
  );
}
