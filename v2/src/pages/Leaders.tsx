import { useSearchParams } from "react-router";
import { useAccount } from "@/lib/chain/wallet";
import { Button, cx, Empty, Eyebrow, Skeleton, Tabs } from "@/components/ui";
import { useTraderCount, useTraders } from "@/lib/api";
import { fmtInt, period } from "@/lib/format";
import { useT } from "@/lib/i18n";
import type { TraderWindow } from "@/lib/types";
import { useTitle } from "@/lib/title";
import { PAGE_SIZE, usePrefetchPages, WINDOWS, type LeaderSort } from "./leaders/api";
import { Pager } from "./leaders/Pager";
import { LeadersPodium } from "./leaders/Podium";
import { windowSpan } from "./leaders/RankMark";
import { Standing } from "./leaders/Standing";
import { LeaderRow, LeadersHead } from "./leaders/Table";

// The leaderboard: traders ranked by profit or volume over a window, a podium for the top three, the viewer's own
// standing, and 50 per page. Window, sort and page live in the URL.

export default function Leaders() {
  const t = useT();
  useTitle(t("Leaders"));
  const [params, setParams] = useSearchParams();
  const w = (WINDOWS as string[]).includes(params.get("window") ?? "") ? (params.get("window") as TraderWindow) : "7d";
  const sort: LeaderSort = params.get("sort") === "volume" ? "volume" : "pnl";
  const page = Math.max(0, Math.floor(Number(params.get("page")) || 1) - 1);
  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "page") next.delete("page");
    setParams(next, { replace: true });
  };

  const { address } = useAccount();
  const me = address?.toLowerCase();
  const { data, isLoading, isError, isPlaceholderData, dataUpdatedAt, refetch } = useTraders(w, sort, page * PAGE_SIZE, PAGE_SIZE);
  const { data: count } = useTraderCount(w);
  const pages = Math.ceil((count?.total ?? 0) / PAGE_SIZE);
  usePrefetchPages(w, sort, page, pages, !!dataUpdatedAt);

  const top = page === 0 ? (data?.slice(0, 3) ?? []) : [];
  const rest = page === 0 ? (data?.slice(3) ?? []) : (data ?? []);
  const firstRank = page === 0 ? 4 : page * PAGE_SIZE + 1;
  const span = windowSpan(t, w);

  return (
    <div className="flex flex-col gap-6 pb-10">
      <header className="flex flex-wrap items-end justify-between gap-5">
        <div className="max-w-[720px]">
          <Eyebrow>
            {t("Leaderboard")}
            {count ? <span className="text-subtle">· {t("{n} traders {span}", { n: fmtInt(count.total), span })}</span> : null}
          </Eyebrow>
          <h1 className="display mt-3 text-[clamp(32px,4vw,56px)]">{t("Leaders")}</h1>
          <p className="mt-3 text-[15px] text-muted">
            {sort === "pnl"
              ? t("Who made the most {span}: closed trades and open positions together.", { span })
              : t("Who traded the most {span}, buys and sells together.", { span })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Tabs
            value={sort}
            onChange={(v) => set("sort", v === "pnl" ? "" : v)}
            items={[
              { value: "pnl", label: t("Profit") },
              { value: "volume", label: t("Volume") },
            ]}
          />
          <Tabs value={w} onChange={(v) => set("window", v === "7d" ? "" : v)} items={WINDOWS.map((x) => ({ value: x, label: x === "all" ? t("All") : period(x) }))} />
        </div>
      </header>

      <Standing address={me} window={w} sort={sort} />

      {isLoading ? (
        <div className="flex flex-col gap-4">
          <Skeleton className="h-[320px] md:h-[400px]" />
          <div className="flex flex-col gap-2">
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        </div>
      ) : isError && !data ? (
        <Empty
          title={t("Couldn't load the leaderboard")}
          sub={t("The network didn't answer. It retries on its own.")}
          action={
            <Button variant="outline" size="sm" onClick={() => refetch()}>
              {t("Retry")}
            </Button>
          }
        />
      ) : !data?.length ? (
        page > 0 ? (
          <Empty
            title={t("Nothing on this page")}
            action={
              <Button variant="outline" size="sm" onClick={() => set("page", "")}>
                {t("Back to page 1")}
              </Button>
            }
          />
        ) : (
          <Empty title={t("No trades {span}", { span })} sub={t("Trades in this window will rank here as they land.")} />
        )
      ) : (
        <div className={cx("flex flex-col gap-6 transition-opacity duration-300", isPlaceholderData && "opacity-60")}>
          {top.length > 0 && <LeadersPodium key={`${w}-${sort}`} top={top} sort={sort} window={w} me={me} />}
          {rest.length > 0 && (
            <section className="panel overflow-hidden pt-3" key={`${w}-${sort}-${page}`}>
              <LeadersHead sort={sort} />
              {rest.map((r, i) => (
                <LeaderRow key={r.trader} r={r} rank={firstRank + i} sort={sort} me={me} i={i} />
              ))}
            </section>
          )}
        </div>
      )}

      <Pager page={page} pages={pages} onChange={(p) => set("page", p ? String(p + 1) : "")} />
    </div>
  );
}
