import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { apiGet } from "@/lib/api";
import { signedPost } from "@/lib/auth";
import type { SignAction } from "@/lib/chain/wallet";
import { signedWith } from "@/lib/pq/keystore";
import type { Profile } from "@/lib/types";
import { authHeader, useSession } from "@/lib/session";

// Data for the profile page that isn't in lib/api.ts.

// ---------- shapes ----------
export interface ProfileCall {
  id: number;
  token: string;
  text: string;
  mcap: number;
  mcap_now: number;
  created_at: number;
  name: string;
  symbol: string;
  image: string;
  graduated: number;
  likes: number;
  dislikes: number;
  likes_hour: number;
  hidden?: boolean;
}

export interface Social {
  followers: number;
  following: number;
  /** The viewer follows this wallet (only known with a session). */
  followedBy: boolean;
}

export interface FollowRow {
  address: string;
  profile: Profile | null;
}

// ---------- reads ----------
export const useProfileCalls = (address: string) =>
  useQuery<ProfileCall[]>({
    queryKey: ["profile-calls", address.toLowerCase()],
    queryFn: () => apiGet(`/api/profiles/${address.toLowerCase()}/calls`),
    enabled: !!address,
    refetchInterval: 15_000,
  });

/** Follower counts, and whether the viewer follows (sent with the viewer's session when there is one). */
export function useSocial(address: string | undefined) {
  const { me, hasSession } = useSession();
  return useQuery<Social>({
    queryKey: ["social", address?.toLowerCase(), hasSession ? me : ""],
    queryFn: () => apiGet(`/api/profiles/${address!.toLowerCase()}/social`, { headers: { accept: "application/json", ...authHeader(me) } }),
    enabled: !!address,
    staleTime: 10_000,
  });
}

/** Follow or unfollow: POST / DELETE /api/follows/:a with the session. */
export function useFollow(address: string) {
  const { me, authed } = useSession();
  const qc = useQueryClient();
  return useCallback(
    async (follow: boolean) => {
      const a = address.toLowerCase();
      const res = await authed<Social>(`/api/follows/${a}`, { method: follow ? "POST" : "DELETE" });
      qc.setQueryData(["social", a, me], res);
      qc.invalidateQueries({ queryKey: ["social"] });
      qc.invalidateQueries({ queryKey: ["my-follows"] });
      return res;
    },
    [address, authed, me, qc],
  );
}

/** The owner's own lists: who they follow, and who follows them. */
export function useMyFollows(kind: "following" | "followers", enabled: boolean) {
  const { me, authed } = useSession();
  return useQuery<FollowRow[]>({
    queryKey: ["my-follows", me, kind],
    queryFn: () => authed(`/api/me/follows?kind=${kind}`),
    enabled: enabled && !!me,
    retry: false,
  });
}

/** Private names the viewer gave other wallets. Loaded only once a session exists (no surprise signatures). */
export function useNotes() {
  const { me, hasSession, authed } = useSession();
  return useQuery<Record<string, string>>({
    queryKey: ["notes", me],
    queryFn: () => authed("/api/me/notes"),
    enabled: !!me && hasSession,
    staleTime: 600_000,
    retry: false,
  });
}

export function useNote(address: string) {
  const { data } = useNotes();
  return data?.[address.toLowerCase()] ?? "";
}

/** Saves (or with an empty name, removes) a private note: PUT /api/me/notes/:a { name }. */
export function useSetNote() {
  const { me, authed } = useSession();
  const qc = useQueryClient();
  return useCallback(
    async (address: string, name: string) => {
      const a = address.toLowerCase();
      const prev = qc.getQueryData<Record<string, string>>(["notes", me]) ?? {};
      const next = { ...prev };
      if (name) next[a] = name;
      else delete next[a];
      qc.setQueryData(["notes", me], next);
      try {
        await authed(`/api/me/notes/${a}`, { method: "PUT", body: JSON.stringify({ name }) });
      } catch (e) {
        qc.setQueryData(["notes", me], prev);
        throw e;
      }
    },
    [authed, me, qc],
  );
}

// ---------- signed actions (one signature each, no session) ----------
export interface ProfileFields {
  name: string;
  avatar: string;
  banner: string;
  bio: string;
}

/** "update-profile" with Name, Avatar, Banner, Bio, posted to /api/profiles/:a. A wallet with a quantum key needs that
 *  key open: it signs the same text. */
export const saveProfile = (address: string, f: ProfileFields, sign: SignAction, withKey: boolean) =>
  signedPost<Profile>(
    `/api/profiles/${address.toLowerCase()}`,
    "update-profile",
    address,
    sign,
    { ...f },
    { Name: f.name, Avatar: f.avatar, Banner: f.banner, Bio: f.bio },
    withKey ? async (text) => ({ quantum: (await signedWith(address, text)).sig }) : undefined,
  );

/** Refetches every profile after an edit. */
export function useRefreshProfiles() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ["profile"] });
    qc.invalidateQueries({ queryKey: ["profiles"] });
  };
}
