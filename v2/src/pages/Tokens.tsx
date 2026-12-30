import { useEffect, useState, type ReactNode } from "react";
import { NETWORK } from "@/config/network";
import { TokenCard } from "@/components/token";
import { Button, ButtonLink, cx, Empty, Eyebrow, Skeleton, Stat, Tabs } from "@/components/ui";
import { useMoney, useStats, useTokenCount, useTokens } from "@/lib/api";
import { fmtInt } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { useTitle } from "@/lib/title";
import type { TokenFilter, TokenSort } from "@/lib/types";
import { PairMenu } from "./landing/Board";
import { PAGE_SIZE, useLiveBoard, usePrefetchToken, useWarmNeighbours } from "./tokens/api";
import { Pager } from "./tokens/Pager";
import { FILTERS, SORTS, useBoardParams } from "./tokens/params";
import { TokenTable, TokenTableSkeleton } from "./tokens/TokenTable";

// Every token, six ways. Sort, filter, pair, search and page live in the URL; grid or table is remembered per
// browser.

const VIEW_KEY = "xl-tokens-view";
type View = "tiles" | "list";

function useView() {
  const [view, setView] = useState<View>(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "tiles";
    } catch {
      return "tiles";
    }
  });
  const pick = (v: View) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      // private mode: the choice lasts for this visit only
    }
  };
  return [view, pick] as const;
}

const CARD_GRID = "grid grid-cols-1 gap-5 md:gap-6 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6";

export default function Tokens() {
  const t = useT();
  useTitle(t("Tokens"));
  const money = useMoney();
  const { params, update } = useBoardParams();
  const { sort, filter, q, quote, page } = params;
  const [view, setView] = useView();
  const list = view === "list";

  const query = { sort, filter, q: q || undefined, quote, spark: true, limit: PAGE_SIZE, offset: page * PAGE_SIZE };
  const { data, isLoading, isPlaceholderData, isError, refetch, isRefetching } = useTokens(query, { refetchInterval: 5_000 });
  useLiveBoard();
  useWarmNeighbours(query, SORTS, FILTERS);
  const prefetch = usePrefetchToken();

  const total = useTokenCount(filter, q || undefined, quote);
  const counts: Record<TokenFilter, number | undefined> = {
    all: useTokenCount("all", q || undefined, quote).data?.total,
    climbing: useTokenCount("climbing", q || undefined, quote).data?.total,
    graduated: useTokenCount("graduated", q || undefined, quote).data?.total,
    dividend: useTokenCount("dividend", q || undefined, quote).data?.total,
    stocks: useTokenCount("stocks", q || undefined, quote).data?.total,
    quantum: useTokenCount("quantum", q || undefined, quote).data?.total,
  };
  const { data: stats } = useStats();

  // The search box types freely; the URL follows a moment later. A search from the nav updates the box.
  const [text, setText] = useState(q);
  useEffect(() => {
    setText((cur) => (cur.trim() === q ? cur : q));
  }, [q]);
  useEffect(() => {
    const v = text.trim();
    if (v === q) return;
    const id = setTimeout(() => update("q", v || undefined), 250);
    return () => clearTimeout(id);
  }, [text, q]); // update is rebuilt every render; text and q are what matter

  const loading = isLoading || (isPlaceholderData && !data?.length);
  const switching = isPlaceholderData && !loading;
  const pages = loading ? 0 : Math.ceil((total.data?.total ?? 0) / PAGE_SIZE);
  const from = page * PAGE_SIZE + 1;
  const to = page * PAGE_SIZE + (data?.length ?? 0);

  const sorts: { value: TokenSort; label: string }[] = [
    { value: "trending", label: t("Trending") },
    { value: "new", label: t("New") },
    { value: "mcap", label: t("Market cap") },
    { value: "volume", label: t("Volume 24h") },
    { value: "graduating", label: t("Closest to graduation") },
    { value: "active", label: t("Last trade") },
  ];
  const filters: { value: TokenFilter; label: string; on: string }[] = [
    { value: "all", label: t("All"), on: "border-ink/50 bg-panel-2 text-ink" },
    { value: "climbing", label: t("Climbing"), on: "border-accent/50 bg-accent-soft text-accent" },
    { value: "graduated", label: t("Graduated"), on: "border-gold/50 bg-gold-soft text-gold" },
    { value: "dividend", label: t("Dividends"), on: "border-accent/50 bg-accent-soft text-accent" },
    { value: "stocks", label: t("Stock pairs"), on: "border-accent/50 bg-accent-soft text-accent" },
    // until the first signed launch there is nothing behind it
    ...(stats?.quantumSigned || filter === "quantum" ? [{ value: "quantum" as const, label: t("Quantum-signed"), on: "border-accent/50 bg-accent-soft text-accent" }] : []),
  ];

  let body: ReactNode;
  if (loading) {
    body = list ? (
      <TokenTableSkeleton />
    ) : (
      <div className={CARD_GRID}>
        {Array.from({ length: 12 }, (_, i) => (
          <Skeleton key={i} className="h-[208px]" />
        ))}
      </div>
    );
  } else if (isError && !data) {
    body = (
      <Empty
        title={t("Couldn't load tokens")}
        sub={t("The board retries on its own. You can also try now.")}
        action={
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isRefetching}>
            {t("Retry")}
          </Button>
        }
      />
    );
  } else if (data?.length) {
    body = list ? (
      <TokenTable tokens={data} first={from} onHover={prefetch} />
    ) : (
      <div className={CARD_GRID}>
        {data.map((tk, i) => (
          <div key={tk.address} className="grid" onPointerEnter={() => prefetch(tk.address)} onFocus={() => prefetch(tk.address)}>
            <TokenCard tk={tk} i={i} />
          </div>
        ))}
      </div>
    );
  } else if (page > 0) {
    body = (
      <Empty
        title={t("This page is empty")}
        action={
          <Button variant="outline" size="sm" onClick={() => update("page", undefined)}>
            {t("Back to page 1")}
          </Button>
        }
      />
    );
  } else if (q) {
    body = (
      <Empty
        title={t("No tokens match “{q}”", { q })}
        sub={t("Try another name or ticker, or clear the search.")}
        action={
          <Button variant="outline" size="sm" onClick={() => setText("")}>
            {t("Clear search")}
          </Button>
        }
      />
    );
  } else {
    body = <Empty title={t("No tokens here yet")} action={<ButtonLink to="/create">{t("Launch the first")}</ButtonLink>} />;
  }

  return (
    <div className="pb-16">
      <header className="mb-7 grid gap-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
        <div>
          <Eyebrow>
            {t("Registry")} · {NETWORK.name}
          </Eyebrow>
          <h1 className="display rise mt-4 text-[clamp(32px,4vw,56px)]">{t("Tokens")}</h1>
          <p className="mt-3 max-w-[560px] text-[15px] text-muted">
            {t("Every token launched here, live: price, volume, holders and how far each one is from graduation.")}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-x-8 gap-y-4">
          <dl className="grid min-w-0 flex-1 grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4 lg:flex-none">
            <Stat label={t("Tokens")} value={stats ? fmtInt(stats.tokens) : "—"} />
            <Stat label={t("Pay dividends")} value={stats ? fmtInt(stats.dividendCoins) : "—"} />
            <Stat label={t("Graduated")} value={stats ? fmtInt(stats.graduated) : "—"} />
            <Stat label={t("Vol 24h")} value={stats ? money(stats.volume24h) : "—"} />
          </dl>
          <ButtonLink to="/create" arrow className="w-full sm:w-auto">
            {t("Launch a token")}
          </ButtonLink>
        </div>
      </header>

      <div className="panel frame mb-4 p-2.5 sm:p-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <Tabs
            value={sort}
            onChange={(v) => update("sort", v)}
            items={sorts}
            className="no-scrollbar max-w-full overflow-x-auto [&>button]:whitespace-nowrap"
          />
          <div className="flex w-full min-w-0 items-center gap-2 md:ml-auto md:w-auto">
            <label className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-full border border-line bg-panel-2 px-3 transition focus-within:border-accent md:w-64 md:flex-none">
              <svg viewBox="0 0 24 24" className="size-3.5 shrink-0 text-subtle" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
              <input
                type="search"
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && setText("")}
                placeholder={t("Filter by name or symbol")}
                aria-label={t("Filter by name or symbol")}
                className="h-full min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-subtle [&::-webkit-search-cancel-button]:hidden"
              />
              {text && (
                <button type="button" onClick={() => setText("")} aria-label={t("Clear search")} className="text-[11px] text-subtle hover:text-ink">
                  ✕
                </button>
              )}
            </label>
            <div role="group" aria-label={t("Layout")} className="flex shrink-0 gap-0.5 rounded-full border border-line bg-panel-2 p-0.5">
              {(["tiles", "list"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setView(v)}
                  aria-pressed={view === v}
                  aria-label={v === "tiles" ? t("Grid") : t("Table")}
                  title={v === "tiles" ? t("Grid") : t("Table")}
                  className={cx(
                    "grid h-8 w-9 place-items-center rounded-full transition",
                    view === v ? "bg-panel text-accent shadow-[0_0_0_1px_var(--line-2)]" : "text-muted hover:text-ink",
                  )}
                >
                  <ViewIcon view={v} />
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-line pt-2.5">
          {filters.map((x) => (
            <button
              key={x.value}
              type="button"
              onClick={() => update("filter", x.value)}
              aria-pressed={filter === x.value}
              className={cx(
                "inline-flex h-8 items-center gap-2 rounded-full border px-3 font-mono text-[11px] tracking-[0.08em] whitespace-nowrap uppercase transition",
                filter === x.value ? x.on : "border-line text-muted hover:border-line-2 hover:text-ink",
              )}
            >
              {x.label}
              {counts[x.value] !== undefined && <span className="num tracking-normal opacity-70">{fmtInt(counts[x.value])}</span>}
            </button>
          ))}
          <span className="ml-auto flex items-center gap-3">
            <PairMenu value={quote ?? null} onChange={(a) => update("quote", a ?? undefined)} />
            {!loading && !!data?.length && total.data !== undefined && (
              <span className="num hidden text-[11.5px] text-muted sm:inline">
                {t("{from}–{to} of {total}", { from: fmtInt(from), to: fmtInt(to), total: fmtInt(total.data.total) })}
              </span>
            )}
            <span className="label flex items-center gap-1.5 text-[10px]" title={t("Updates as trades land")}>
              <i className="size-1.5 rounded-full bg-up blink" />
              {t("Live")}
            </span>
          </span>
        </div>
      </div>

      <div aria-busy={switching || undefined} className={cx("transition-opacity duration-150", switching && "pointer-events-none opacity-40")}>
        {body}
      </div>

      <div className="mt-6">
        <Pager page={page} pages={pages} onChange={(p) => update("page", p + 1)} />
      </div>
    </div>
  );
}

function ViewIcon({ view }: { view: View }) {
  return view === "tiles" ? (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden>
      {[2.5, 9.5].flatMap((y) => [2.5, 9.5].map((x) => <rect key={`${x}-${y}`} x={x} y={y} width="4.5" height="4.5" rx="1" fill="currentColor" />))}
    </svg>
  ) : (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
      <path d="M2 3.5h12M2 8h12M2 12.5h12" />
    </svg>
  );
}
