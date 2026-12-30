import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { apiGet } from "@/lib/api";
import type { Trader, TraderWindow } from "@/lib/types";

export type LeaderSort = "pnl" | "volume";
export const PAGE_SIZE = 50;
export const WINDOWS: TraderWindow[] = ["24h", "7d", "30d", "all"];

/** Where a wallet stands: rank is null when it has no trades in the window. */
export interface TraderRank {
  rank: number | null;
  total: number;
  volume: number;
  pnl: number;
}

export const useTraderRank = (address: string | undefined, window: TraderWindow, sort: LeaderSort = "pnl") =>
  useQuery<TraderRank>({
    queryKey: ["trader-rank", address?.toLowerCase(), window, sort],
    queryFn: () => apiGet(`/api/traders/rank/${address?.toLowerCase()}?window=${window}&sort=${sort}`),
    enabled: !!address,
    refetchInterval: 15_000,
    placeholderData: (prev) => prev,
  });

/** Warms the pages next to the current one, like the old leaderboard did, so paging feels instant. */
export function usePrefetchPages(window: TraderWindow, sort: LeaderSort, page: number, pages: number, ready: boolean) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!ready) return;
    for (const p of [page + 1, page - 1]) {
      if (p < 0 || p >= pages) continue;
      const offset = p * PAGE_SIZE;
      qc.prefetchQuery({
        queryKey: ["traders", window, sort, offset, PAGE_SIZE],
        queryFn: () => apiGet<Trader[]>(`/api/traders?window=${window}&sort=${sort}&offset=${offset}&limit=${PAGE_SIZE}`),
        staleTime: 10_000,
      });
    }
  }, [qc, window, sort, page, pages, ready]);
}
