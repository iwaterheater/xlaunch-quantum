import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { ApiError, apiGet, useLiveChannel, useToken, useUser } from "@/lib/api";
import type { Call, Candle, HolderStats, Token, Trade, WalletReward } from "@/lib/types";
import { useSession } from "@/lib/session";
import { useMyVotes, useVote } from "../calls/api";
import type { CallEligibility, TokenFull } from "./types";

// Page-specific data for /token/:address.

/** The token, with the extra fields of its detail answer. A 404 stops retrying at once. */
export function useTokenFull(address: string | undefined) {
  const r = useToken(address, { retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2 });
  return { ...r, data: r.data as TokenFull | undefined };
}

/** Pushes from the token's live channel: the new row and trades land in the cache at once. */
export function useTokenLive(address: string) {
  const qc = useQueryClient();
  const a = address.toLowerCase();
  const last = useRef(0);
  useLiveChannel(`token:${a}`, (m) => {
    if (m.t !== "token" || String(m.token ?? "").toLowerCase() !== a) return;
    const row = m.row as Partial<TokenFull> | undefined;
    if (row) qc.setQueryData<Token>(["token", a], (old) => (old ? ({ ...old, ...row } as Token) : old));
    if (m.trades?.length) {
      qc.setQueriesData<Trade[]>({ queryKey: ["token-trades", a] }, (old) => {
        if (!old) return old;
        const seen = new Set(old.map((x) => x.id));
        const fresh = m.trades!.filter((x) => !seen.has(x.id));
        return fresh.length ? [...fresh.sort((x, y) => y.ts - x.ts || y.id - x.id), ...old].slice(0, Math.max(old.length, 100)) : old;
      });
    }
    qc.invalidateQueries({ queryKey: ["token-candles", a] });
    // Heavier answers refresh at most every few seconds.
    if (Date.now() - last.current > 4000) {
      last.current = Date.now();
      qc.invalidateQueries({ queryKey: ["holder-stats", a] });
      qc.invalidateQueries({ queryKey: ["token-calls", a] });
    }
  });
}

/** One wallet's trades in this token. */
export const useTraderTrades = (token: string, trader: string | undefined, enabled = true) =>
  useQuery<Trade[]>({
    queryKey: ["trader-trades", token.toLowerCase(), trader?.toLowerCase()],
    queryFn: () => apiGet(`/api/tokens/${token.toLowerCase()}/trades?trader=${trader!.toLowerCase()}&limit=500`),
    enabled: !!trader && enabled,
    refetchInterval: 15_000,
  });

/** Dividends of a wallet, coin by coin: what waits and what it already got. */
export const useWalletRewards = (wallet: string | undefined) =>
  useQuery<WalletReward[]>({
    queryKey: ["wallet-rewards", wallet?.toLowerCase()],
    queryFn: () => apiGet(`/api/users/${wallet!.toLowerCase()}/rewards`),
    enabled: !!wallet,
    refetchInterval: 30_000,
  });

export const useCallEligibility = (token: string, wallet: string | undefined) =>
  useQuery<CallEligibility>({
    queryKey: ["call-eligibility", token.toLowerCase(), wallet?.toLowerCase()],
    queryFn: () => apiGet(`/api/tokens/${token.toLowerCase()}/calls/eligibility?address=${wallet!.toLowerCase()}`),
    enabled: !!wallet,
    refetchInterval: (q) => ((q.state.data?.balance ?? 0) > 0 ? 5_000 : 1_500),
    refetchOnMount: "always",
  });

/** Tokens the creator launched, newest first. */
export function useCreatorTokens(creator: string | undefined) {
  const r = useUser(creator);
  return { ...r, data: r.data ? [...r.data.created].sort((a, b) => b.created_at - a.created_at) : undefined };
}

/** Older candles than the oldest one loaded. */
export const fetchOlderCandles = (token: string, interval: number, before: number) =>
  apiGet<Candle[]>(`/api/tokens/${token.toLowerCase()}/candles?interval=${interval}&before=${before}`);
export const CANDLE_PAGE = 2000;
export const CANDLE_CAP = 30_000;

// ---------------------------------------------------------------- signed-in answers (session)
/** Holders the viewer follows (needs a session: the follow list is private). */
export function useFollowingHolders(token: string, enabled: boolean) {
  const { me: address, authed } = useSession();
  return useQuery<HolderStats>({
    queryKey: ["holder-stats", token.toLowerCase(), "following", address],
    queryFn: () => authed(`/api/tokens/${token.toLowerCase()}/holder-stats?filter=following`),
    enabled: enabled && !!address,
    refetchInterval: 30_000,
    retry: false,
  });
}

/** The viewer's likes (1) and dislikes (-1) on this token's calls, and a way to vote. */
export function useCallVotes(token: string) {
  const { me } = useSession();
  const mine = useMyVotes(token, true).data ?? {};
  const send = useVote();
  return { mine, vote: (call: Call, v: number) => send({ ...call, token }, v, mine[call.id] ?? 0), me };
}

/** Posts a call on this token: holders only, one every two minutes. */
export function usePostCall(token: string) {
  const { authed } = useSession();
  const qc = useQueryClient();
  const a = token.toLowerCase();
  return async (text: string, onChart: boolean) => {
    const c = await authed<Call>(`/api/tokens/${a}/calls`, { method: "POST", body: JSON.stringify({ text, onChart }) });
    qc.setQueryData<Call[]>(["token-calls", a], (l) => [c, ...(l ?? []).filter((x) => x.id !== c.id)]);
    qc.setQueriesData<CallEligibility>({ queryKey: ["call-eligibility"] }, (e) => e && { ...e, cooldown: 120 });
    return c;
  };
}
