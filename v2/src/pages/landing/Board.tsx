import { useMemo, useState } from "react";
import { findQuote, QUOTES } from "@/config/quotes";
import { TokenCard, TokenRow, TokenRowHead } from "@/components/token";
import { ButtonLink, cx, Empty, QuoteIcon, SectionHead, Skeleton } from "@/components/ui";
import { useClickOutside } from "@/components/wallet";
import { useTokenCount, useTokens, useTokensByAddress } from "@/lib/api";
import { useWatchlist } from "@/lib/watch";
import { fmtInt } from "@/lib/format";
import { useT } from "@/lib/i18n";
import type { TokenFilter, TokenSort } from "@/lib/types";

const CARD_GRID = "grid grid-cols-1 gap-5 md:gap-6 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6";
/** Five rows of six on a wide screen. */
const SHOW = 30;
/** Phones show the board one card to a row, so only the first few, then a button to the whole list. */
const PHONE = 8;

// The board: every token, by tab (what they are), pair (what they trade against), sort and a few filters, as cards
// or a table. The filters the API cannot narrow ("has socials", "burns", "quantum-signed") are applied to the top 200
// of the chosen sort.

type Tab = "all" | "new" | "climbing" | "graduated" | "dividend" | "stocks" | "watch";
type View = "grid" | "list";

export function Board() {
  const t = useT();
  const watch = useWatchlist();
  const [tab, setTab] = useState<Tab>("all");
  const [sort, setSort] = useState<TokenSort>("trending");
  const [socials, setSocials] = useState(false);
  const [burns, setBurns] = useState(false);
  const [signed, setSigned] = useState(false);
  const [view, setView] = useState<View>("grid");
  /** Only tokens on this pair (its token's address), or every pair. */
  const [pair, setPair] = useState<string | null>(null);
  const total = useTokenCount("all", undefined, pair ?? undefined).data?.total;

  const sorts: { value: TokenSort; label: string }[] = [
    { value: "trending", label: t("Trending") },
    { value: "new", label: t("Newest") },
    { value: "mcap", label: t("Market cap") },
    { value: "volume", label: t("Volume 24h") },
    { value: "graduating", label: t("Closest to graduation") },
    { value: "active", label: t("Last trade") },
  ];
  const tabs: { value: Tab; label: string; count?: number }[] = [
    { value: "all", label: t("All tokens"), count: total },
    { value: "new", label: t("New") },
    { value: "climbing", label: t("Climbing") },
    { value: "graduated", label: t("Graduated") },
    { value: "dividend", label: t("Dividends") },
    { value: "stocks", label: t("Stock pairs") },
    { value: "watch", label: t("Watchlist"), count: watch.list.size },
  ];

  const effSort: TokenSort = tab === "new" ? "new" : sort;
  const filter: TokenFilter = tab === "new" || tab === "watch" ? "all" : tab;
  const local = socials || burns || signed;
  const list = useTokens(
    {
      sort: effSort,
      filter,
      quote: pair ?? undefined,
      limit: local ? 200 : SHOW,
      spark: true,
    },
    { enabled: tab !== "watch" },
  );
  const saved = useTokensByAddress(tab === "watch" ? [...watch.list].slice(0, SHOW) : []);
  const source = tab === "watch" ? saved : list;
  const data = useMemo(() => {
    let out = source.data ?? [];
    if (socials) out = out.filter((x) => !!(x.twitter || x.website || x.telegram));
    if (burns) out = out.filter((x) => x.burned > 0);
    if (signed) out = out.filter((x) => !!x.quantum);
    // the watchlist is read by address, so its pair filter is applied here
    if (tab === "watch" && pair) out = out.filter((x) => x.quote === pair);
    return out.slice(0, SHOW);
  }, [source.data, tab, socials, burns, signed, pair]);
  const filters = (socials ? 1 : 0) + (burns ? 1 : 0) + (signed ? 1 : 0);
  const all = `/tokens?sort=${effSort}&filter=${filter}${pair ? `&quote=${pair}` : ""}`;

  return (
    <section className="mx-auto max-w-[1680px] px-4 pt-14 sm:px-6 md:pt-20">
      <SectionHead
        eyebrow={t("The board")}
        title={t("Every token, live.")}
        sub={t("Every token launched here, ranked six ways and updated as trades land.")}
        right={
          <ButtonLink to={all} variant="ghost" size="sm" arrow>
            {t("View all")}
          </ButtonLink>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-line pb-3">
        <nav aria-label={t("Show")} className="no-scrollbar -mb-3 flex max-w-full min-w-0 items-center gap-5 overflow-x-auto pb-3">
          {tabs.map((x) => (
            <button
              key={x.value}
              type="button"
              aria-pressed={tab === x.value}
              onClick={() => setTab(x.value)}
              className={cx(
                "relative flex shrink-0 items-center gap-1.5 py-1 text-[14px] whitespace-nowrap transition",
                tab === x.value ? "font-medium text-ink" : "text-muted hover:text-ink",
              )}
            >
              {x.label}
              {x.count != null && <span className="num rounded-full bg-panel-2 px-1.5 text-[11px] text-muted">{fmtInt(x.count)}</span>}
              {tab === x.value && <span className="bg-grad absolute inset-x-0 -bottom-[13px] h-[2px] rounded-full" />}
            </button>
          ))}
        </nav>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <PairMenu value={pair} onChange={setPair} />
          <SortMenu value={effSort} options={sorts} disabled={tab === "new"} onChange={setSort} />
          <FilterMenu count={filters} socials={socials} setSocials={setSocials} burns={burns} setBurns={setBurns} signed={signed} setSigned={setSigned} />
          <div role="group" aria-label={t("Layout")} className="flex shrink-0 gap-0.5 rounded-full border border-line bg-panel-2 p-0.5">
            {(["list", "grid"] as const).map((x) => (
              <button
                key={x}
                type="button"
                aria-pressed={view === x}
                aria-label={x === "grid" ? t("Grid") : t("Table")}
                title={x === "grid" ? t("Grid") : t("Table")}
                onClick={() => setView(x)}
                className={cx(
                  "grid h-8 w-9 place-items-center rounded-full transition",
                  view === x ? "bg-panel text-ink shadow-[0_0_0_1px_var(--line-2)]" : "text-muted hover:text-ink",
                )}
              >
                <ViewGlyph view={x} />
              </button>
            ))}
          </div>
        </div>
      </div>

      {source.isLoading ? (
        <div className={CARD_GRID}>
          {Array.from({ length: SHOW }, (_, i) => (
            <Skeleton key={i} className="h-[208px]" />
          ))}
        </div>
      ) : data.length ? (
        view === "grid" ? (
          <>
            <div className={CARD_GRID}>
              {data.map((tk, i) => (
                <div key={tk.address} className={cx("grid", i >= PHONE && "max-sm:hidden")}>
                  <TokenCard tk={tk} i={i} />
                </div>
              ))}
            </div>
            {data.length > PHONE && (
              <ButtonLink to={all} variant="ghost" className="mt-5 w-full sm:hidden" arrow>
                {t("View all")}
              </ButtonLink>
            )}
          </>
        ) : (
          <div className="panel overflow-hidden px-2">
            <TokenRowHead />
            {data.map((tk, i) => (
              <TokenRow key={tk.address} tk={tk} rank={i + 1} />
            ))}
          </div>
        )
      ) : tab === "watch" ? (
        <Empty title={t("Your watchlist is empty")} sub={t("Tap the star on a token to keep it here.")} />
      ) : (
        <Empty title={t("No tokens here yet")} action={<ButtonLink to="/create">{t("Launch the first")}</ButtonLink>} />
      )}
    </section>
  );
}

/** What the tokens shown trade against: every pair, or one of the seventeen. */
export function PairMenu({ value, onChange }: { value: string | null; onChange: (address: string | null) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useClickOutside(open, () => setOpen(false));
  const on = findQuote(value);
  const pick = (a: string | null) => {
    onChange(a);
    setOpen(false);
  };
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cx("flex h-9 items-center gap-2 rounded-full border px-3.5 text-[13px] whitespace-nowrap transition", on ? "border-accent/60" : "border-line-2 hover:border-ink")}
      >
        <span className="text-muted">{t("Pair")}</span>
        {on && <QuoteIcon quote={on} className="size-4" />}
        <b className="font-medium">{on ? on.ticker : t("All")}</b>
        <Chevron />
      </button>
      {open && (
        <div className="panel rise absolute left-0 z-30 mt-2 w-[min(330px,calc(100vw-2.5rem))] p-1.5 sm:right-0 sm:left-auto">
          <button type="button" onClick={() => pick(null)} className={cx("flex h-9 w-full items-center rounded-[10px] px-3 text-left text-[13px] hover:bg-panel-2", !value && "text-accent")}>
            {t("All pairs")}
          </button>
          <div className="grid max-h-[320px] grid-cols-2 gap-x-1 overflow-y-auto">
            {QUOTES.map((q) => (
              <button
                key={q.address}
                type="button"
                onClick={() => pick(q.address)}
                className={cx("flex h-10 min-w-0 items-center gap-2 rounded-[10px] px-2.5 text-left hover:bg-panel-2", q.address === value && "text-accent")}
              >
                <QuoteIcon quote={q} className="size-5" />
                <span className="min-w-0">
                  <span className="block text-[12.5px] leading-tight font-medium">{q.ticker}</span>
                  <span className="block truncate text-[11px] leading-tight text-subtle">{q.name}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const Chevron = () => (
  <svg viewBox="0 0 12 12" className="size-3 text-muted" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
    <path d="m3 4.5 3 3 3-3" />
  </svg>
);

const ViewGlyph = ({ view }: { view: View }) =>
  view === "grid" ? (
    <svg viewBox="0 0 16 16" className="size-3.5" fill="currentColor" aria-hidden>
      <rect x="1.5" y="1.5" width="5.5" height="5.5" rx="1.2" />
      <rect x="9" y="1.5" width="5.5" height="5.5" rx="1.2" />
      <rect x="1.5" y="9" width="5.5" height="5.5" rx="1.2" />
      <rect x="9" y="9" width="5.5" height="5.5" rx="1.2" />
    </svg>
  ) : (
    <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
      <path d="M2 4h12M2 8h12M2 12h12" />
    </svg>
  );

function SortMenu({
  value,
  options,
  disabled,
  onChange,
}: {
  value: TokenSort;
  options: { value: TokenSort; label: string }[];
  disabled?: boolean;
  onChange: (v: TokenSort) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useClickOutside(open, () => setOpen(false));
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        disabled={disabled}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex h-9 items-center gap-2 rounded-full border border-line-2 px-3.5 text-[13px] whitespace-nowrap transition hover:border-ink disabled:opacity-60 disabled:hover:border-line-2"
      >
        <span className="text-muted">{t("Sort")}</span>
        <b className="font-medium">{options.find((o) => o.value === value)?.label}</b>
        <Chevron />
      </button>
      {open && (
        <div className="panel rise absolute right-0 z-30 mt-2 w-52 p-1.5">
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              onClick={() => {
                onChange(o.value);
                setOpen(false);
              }}
              className={cx(
                "flex h-9 w-full items-center rounded-[10px] px-3 text-left text-[13px] hover:bg-panel-2",
                o.value === value ? "text-accent" : "text-ink",
              )}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function FilterMenu(p: {
  count: number;
  socials: boolean;
  setSocials: (v: boolean) => void;
  burns: boolean;
  setBurns: (v: boolean) => void;
  signed: boolean;
  setSigned: (v: boolean) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useClickOutside(open, () => setOpen(false));
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cx(
          "flex h-9 items-center gap-2 rounded-full border px-3.5 text-[13px] whitespace-nowrap transition",
          p.count ? "border-accent/60 text-accent" : "border-line-2 hover:border-ink",
        )}
      >
        <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
          <path d="M2 4h7M12 4h2M2 12h2M7 12h7" />
          <circle cx="10.5" cy="4" r="1.5" />
          <circle cx="5.5" cy="12" r="1.5" />
        </svg>
        {t("Filters")}
        {p.count > 0 && <span className="num grid size-[18px] place-items-center rounded-full bg-accent text-[10.5px] text-accent-ink">{p.count}</span>}
      </button>
      {open && (
        <div className="panel rise absolute right-0 z-30 mt-2 w-[280px] p-4">
          <div className="grid gap-2.5">
            <Check on={p.socials} onChange={p.setSocials} label={t("Has X, site or Telegram")} />
            <Check on={p.burns} onChange={p.setBurns} label={t("Burns tokens")} />
            <Check on={p.signed} onChange={p.setSigned} label={t("Quantum-signed launch")} />
          </div>
          {p.count > 0 && (
            <button
              type="button"
              onClick={() => {
                p.setSocials(false);
                p.setBurns(false);
                p.setSigned(false);
              }}
              className="label mt-4 text-[10px] text-accent hover:underline"
            >
              {t("Clear filters")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Check({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-2.5 text-[13px] text-ink">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} className="size-4 accent-[var(--accent)]" />
      {label}
    </label>
  );
}
