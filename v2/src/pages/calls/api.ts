import { useQuery, useQueryClient, type Query } from "@tanstack/react-query";
import { useCallback } from "react";
import { apiGet } from "@/lib/api";
import type { Call } from "@/lib/types";
import { useSession } from "@/lib/session";

// What the calls hall reads and sends: /api/calls (newest), ?before=<id> (older pages), ?tokens=a,b (calls on given
// tokens), /api/me/following-calls and /api/me/call-votes?token= (signed in), POST /api/calls/:id/vote.

/** The newest calls. Same cache entry as the shared useCalls, polled faster while the hall is open. */
export const useCallsFeed = () => useQuery<Call[]>({ queryKey: ["calls"], queryFn: () => apiGet("/api/calls"), refetchInterval: 4000 });

export const fetchOlderCalls = (before: number) => apiGet<Call[]>(`/api/calls?before=${before}`);

/** Calls on the tokens the viewer holds (at most 200 tokens). */
export const useHeldCalls = (tokens: string[], enabled: boolean) =>
  useQuery<Call[]>({
    queryKey: ["calls-held", tokens.join(",")],
    queryFn: () => apiGet(`/api/calls?tokens=${tokens.join(",")}`),
    enabled: enabled && tokens.length > 0,
    refetchInterval: 5000,
  });

/** Calls from wallets the viewer follows. Needs a session; never asks for a signature by itself. */
export function useFollowingCalls(enabled: boolean) {
  const { me, hasSession, authed } = useSession();
  return useQuery<Call[]>({
    queryKey: ["calls-following", me],
    queryFn: () => authed("/api/me/following-calls"),
    enabled: enabled && !!me && hasSession,
    refetchInterval: 5000,
    retry: false,
  });
}

/** The viewer's votes on one token's calls: { [callId]: 1 | -1 | 0 }. */
export function useMyVotes(token: string, enabled: boolean) {
  const { me, hasSession, authed } = useSession();
  return useQuery<Record<number, number>>({
    queryKey: ["call-votes", token.toLowerCase(), me],
    queryFn: () => authed(`/api/me/call-votes?token=${token.toLowerCase()}`),
    enabled: enabled && !!me && hasSession,
    staleTime: 60_000,
    retry: false,
  });
}

// Every cached list of calls, so a vote shows up wherever the call is on screen (this hall, a token's calls tab).
const CALL_LISTS = new Set(["calls", "calls-held", "calls-following", "token-calls"]);
const isCallList = (q: Query) => CALL_LISTS.has(String(q.queryKey[0]));

interface VoteResult {
  id: number;
  likes: number;
  dislikes: number;
  likes_hour: number;
  mine: number;
}

/** Applies a vote change to a call's counts the way the server will. */
export function withVote(c: Call, vote: number, before: number): Call {
  return {
    ...c,
    likes: (c.likes ?? 0) + (vote === 1 ? 1 : 0) - (before === 1 ? 1 : 0),
    dislikes: (c.dislikes ?? 0) + (vote === -1 ? 1 : 0) - (before === -1 ? 1 : 0),
    likes_hour: Math.max(0, (c.likes_hour ?? 0) + (vote === 1 && before !== 1 ? 1 : 0) - (before === 1 && vote !== 1 ? 1 : 0)),
  };
}

/**
 * Like (1), dislike (-1) or take a vote back (0). Optimistic: counts change at once and roll back on failure.
 * `patch` lets the caller update calls it keeps outside the cache (older pages).
 */
export function useVote() {
  const { me, authed } = useSession();
  const qc = useQueryClient();
  return useCallback(
    async (call: Call, vote: number, before: number, patch?: (fn: (c: Call) => Call) => void) => {
      const token = (call.token ?? "").toLowerCase();
      const votesKey = ["call-votes", token, me];
      const map = (fn: (c: Call) => Call) => {
        qc.setQueriesData<Call[]>({ predicate: isCallList }, (old) => (Array.isArray(old) ? old.map((c) => (c.id === call.id ? fn(c) : c)) : old));
        patch?.((c) => (c.id === call.id ? fn(c) : c));
      };
      map((c) => withVote(c, vote, before));
      qc.setQueryData<Record<number, number>>(votesKey, (v) => ({ ...(v ?? {}), [call.id]: vote }));
      try {
        const r = await authed<VoteResult>(`/api/calls/${call.id}/vote`, { method: "POST", body: JSON.stringify({ vote }) });
        map((c) => ({ ...c, likes: r.likes, dislikes: r.dislikes, likes_hour: r.likes_hour }));
        qc.setQueryData<Record<number, number>>(votesKey, (v) => ({ ...(v ?? {}), [call.id]: r.mine }));
      } catch (e) {
        map((c) => withVote(c, before, vote));
        qc.setQueryData<Record<number, number>>(votesKey, (v) => ({ ...(v ?? {}), [call.id]: before }));
        throw e;
      }
    },
    [authed, me, qc],
  );
}
