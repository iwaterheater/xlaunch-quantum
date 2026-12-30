import { useCallback, useRef, useSyncExternalStore } from "react";
import { ApiError } from "./api";
import { signedPost } from "./auth";
import { useAccount, useSignAction } from "./chain/wallet";
import { useT } from "./i18n";

// Requests made in the name of a wallet (calls, votes, follows, notes): the wallet signs "sign-in" once, no transaction,
// the server answers with a token, and every request after that carries it. The token is kept in this browser under
// xl-session-<wallet>. A 401 signs in once more and tries again.

interface Session {
  token: string;
  expires: number;
}

const storageKey = (a: string) => `xl-session-${a.toLowerCase()}`;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => {
  subs.add(f);
  const onStorage = (e: StorageEvent) => e.key?.startsWith("xl-session-") && f();
  window.addEventListener("storage", onStorage);
  return () => {
    subs.delete(f);
    window.removeEventListener("storage", onStorage);
  };
};

export function sessionToken(address?: string | null): string | null {
  if (!address) return null;
  try {
    const s = JSON.parse(localStorage.getItem(storageKey(address)) ?? "null") as Session | null;
    return s && s.expires > Date.now() / 1000 + 60 ? s.token : null;
  } catch {
    return null;
  }
}

function saveSession(address: string, s: Session) {
  try {
    localStorage.setItem(storageKey(address), JSON.stringify(s));
  } catch {}
  emit();
}

function dropSession(address: string) {
  try {
    localStorage.removeItem(storageKey(address));
  } catch {}
  emit();
}

/** The Bearer header for public endpoints that answer more when they know the viewer (e.g. /social). */
export const authHeader = (address?: string | null): Record<string, string> => {
  const token = sessionToken(address);
  return token ? { authorization: `Bearer ${token}` } : {};
};

/** An error that means "connect a wallet first": callers open the connect dialog on it. */
export const isConnectError = (e: unknown) => (e as { code?: string })?.code === "connect";

export function useSession() {
  const t = useT();
  const { address } = useAccount();
  const sign = useSignAction();
  const me = address?.toLowerCase() ?? "";
  const token = useSyncExternalStore(subscribe, () => sessionToken(me));
  // Guards against the wallet switching account while a request is in flight.
  const live = useRef(me);
  live.current = me;

  const needWallet = useCallback(() => Object.assign(new Error(t("Connect a wallet first")), { code: "connect" }), [t]);

  const signIn = useCallback(async () => {
    if (!me) throw needWallet();
    const s = await signedPost<Session>("/api/auth/session", "sign-in", me, sign);
    if (live.current !== me) throw needWallet();
    saveSession(me, s);
    return s.token;
  }, [me, sign, needWallet]);

  const authed = useCallback(
    async <T>(path: string, init: RequestInit = {}): Promise<T> => {
      if (!me) throw needWallet();
      const send = (token: string) =>
        fetch(path, {
          ...init,
          headers: { "content-type": "application/json", accept: "application/json", ...(init.headers ?? {}), authorization: `Bearer ${token}` },
        });
      let res = await send(sessionToken(me) ?? (await signIn()));
      if (live.current !== me) throw needWallet();
      if (res.status === 401) {
        dropSession(me);
        res = await send(await signIn());
      }
      const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
      if (!res.ok) throw new ApiError(body.error ?? `request failed (${res.status})`, res.status, body.code);
      if (live.current !== me) throw needWallet();
      return body as T;
    },
    [me, signIn, needWallet],
  );

  return { me, token, hasSession: !!token, signIn, authed };
}

export const isRejected = (e: unknown) => {
  const x = e as { shortMessage?: string; message?: string };
  return /user rejected|user denied|rejected the request|ACTION_REJECTED/i.test(`${x?.shortMessage ?? ""} ${x?.message ?? ""}`);
};

/** What went wrong, in the reader's language: our server's answers by their codes, a lost connection, a refusal in the
 *  wallet. Only a wallet's own words are passed on as they are. */
export function errMessage(e: unknown, t: (s: string) => string) {
  if (isRejected(e)) return t("You cancelled in your wallet. Nothing was signed or sent.");
  const x = e as { shortMessage?: string; message?: string; name?: string };
  if (e instanceof ApiError) return serverSays(e, t);
  if (x?.name === "TimeoutError" || /failed to fetch|load failed|networkerror|network request failed/i.test(x?.message ?? ""))
    return t("The connection dropped. Check your network and try again.");
  return x?.shortMessage ?? x?.message?.split("\n")[0] ?? t("Something went wrong");
}

function serverSays(e: ApiError, t: (s: string) => string) {
  switch (e.code) {
    case "nonce":
      return t("That took too long. Try again.");
    case "signature":
      return t("The signature didn't match. Try again.");
    case "signin":
      return t("Sign in with your wallet first.");
    case "quantum":
      return t("This needs the signature of your quantum key.");
    case "bound":
      return t("This wallet has another quantum key, which has to agree to this.");
    case "taken":
      return t("This name is taken. Pick another one.");
    case "holder":
      return t("Only holders can call this token.");
    case "cooldown":
      return t("One call every 2 minutes. Wait a little.");
    case "own":
      return t("You can't vote on your own call.");
    case "limit":
      return t("That is as many as one account can keep. Remove some first.");
    case "full":
      return t("The image storage is full. Try again later.");
  }
  if (e.status === 413) return t("The image has to be under 4 MB.");
  if (e.status === 415) return t("Choose a PNG, JPG, GIF or WebP image");
  if (e.status === 429) return t("Too many requests. Wait a moment and try again.");
  if (e.status >= 500) return t("The server didn't answer. Try again in a moment.");
  return t("Something went wrong");
}
