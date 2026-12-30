import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { apiGet, listQuery, useLiveChannel, type TokenListParams } from "@/lib/api";
import type { Token, TokenFilter, TokenSort } from "@/lib/types";

// Data for the tokens board beyond the shared hooks: prefetching the neighbouring views, and a live refresh when
// trades land.

export const PAGE_SIZE = 50;
const WARM_DELAY = 300;
const WARM_EVERY = 30_000;

// The same key and query the shared useTokens uses, so prefetched lists land in its cache.
const listOptions = (p: TokenListParams) => ({
  queryKey: ["tokens", p],
  queryFn: () => apiGet<Token[]>(`/api/tokens?${listQuery(p)}`),
  staleTime: 10_000,
});

/** Loads the next page and the first page of every other sort and filter in the background (skipped while searching). */
export function useWarmNeighbours(p: TokenListParams, sorts: TokenSort[], filters: TokenFilter[]) {
  const qc = useQueryClient();
  const key = JSON.stringify(p);
  useEffect(() => {
    const cur = JSON.parse(key) as TokenListParams;
    const warm = () => {
      qc.prefetchQuery(listOptions({ ...cur, offset: (cur.offset ?? 0) + (cur.limit ?? PAGE_SIZE) })).catch(() => {});
      if (cur.q) return;
      const first = { ...cur, offset: 0 };
      for (const sort of sorts) if (sort !== cur.sort) qc.prefetchQuery(listOptions({ ...first, sort })).catch(() => {});
      for (const filter of filters) if (filter !== cur.filter) qc.prefetchQuery(listOptions({ ...first, filter })).catch(() => {});
    };
    const once = setTimeout(warm, WARM_DELAY);
    const every = setInterval(warm, WARM_EVERY);
    return () => {
      clearTimeout(once);
      clearInterval(every);
    };
  }, [qc, key]); // sorts and filters are constants of the page
}

/** Loads a token's page data when the pointer rests on its card or row. */
export function usePrefetchToken() {
  const qc = useQueryClient();
  return (address: string) => {
    const a = address.toLowerCase();
    qc.prefetchQuery({ queryKey: ["token", a], queryFn: () => apiGet<Token>(`/api/tokens/${address}`), staleTime: 10_000 }).catch(() => {});
  };
}

/** Refreshes the visible lists when trades land on the live tape, at most every few seconds. */
export function useLiveBoard(minGap = 3000) {
  const qc = useQueryClient();
  const last = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useLiveChannel("tape", (m) => {
    if (m.t !== "tape" || timer.current) return;
    timer.current = setTimeout(
      () => {
        timer.current = undefined;
        last.current = Date.now();
        qc.invalidateQueries({ queryKey: ["tokens"], refetchType: "active" });
      },
      Math.max(0, last.current + minGap - Date.now()),
    );
  });
  useEffect(() => () => clearTimeout(timer.current), []);
}
