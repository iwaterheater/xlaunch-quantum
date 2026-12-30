import { useSearchParams } from "react-router";
import { findQuote } from "@/config/quotes";
import type { TokenFilter, TokenSort } from "@/lib/types";

// The board's state lives in the URL, so links like /tokens?sort=mcap&filter=graduated and /tokens?q=… work, and
// the back button walks through what you looked at.

export const SORTS: TokenSort[] = ["trending", "new", "mcap", "volume", "graduating", "active"];
export const FILTERS: TokenFilter[] = ["all", "climbing", "graduated", "dividend", "stocks", "quantum"];

export interface BoardParams {
  sort: TokenSort;
  filter: TokenFilter;
  q: string;
  /** a pair's address: only what trades against it */
  quote?: string;
  /** zero-based */
  page: number;
}

export function useBoardParams() {
  const [sp, setSp] = useSearchParams();
  const sortRaw = sp.get("sort") as TokenSort | null;
  const filterRaw = sp.get("filter") as TokenFilter | null;
  const params: BoardParams = {
    sort: sortRaw && SORTS.includes(sortRaw) ? sortRaw : "trending",
    filter: filterRaw && FILTERS.includes(filterRaw) ? filterRaw : "all",
    q: (sp.get("q") ?? "").trim(),
    quote: findQuote(sp.get("quote"))?.address,
    page: Math.max(0, (Math.floor(Number(sp.get("page"))) || 1) - 1),
  };

  /** Changes one value; any change but the page goes back to page 1. Defaults are left out of the URL. */
  const update = (key: "sort" | "filter" | "q" | "quote" | "page", value: string | number | undefined) => {
    const next = new URLSearchParams(sp);
    const v = value === undefined ? "" : String(value);
    const isDefault = v === "" || (key === "filter" && v === "all") || (key === "page" && v === "1");
    if (isDefault) next.delete(key);
    else next.set(key, v);
    if (key !== "page") next.delete("page");
    setSp(next, { replace: key === "q" });
  };

  return { params, update };
}
