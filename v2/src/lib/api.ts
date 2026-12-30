import { useQueries, useQuery, useQueryClient, type UseQueryOptions } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { NETWORK } from "@/config/network";
import { fmtOkb, fmtUsd } from "./format";
import type {
  Burn,
  Call,
  OutsideCall,
  OutsideCalls,
  CallKings,
  Candle,
  Dividends,
  FeeClaims,
  HolderFilter,
  HolderStats,
  Profile,
  Stats,
  Token,
  TokenFilter,
  TokenSort,
  Trade,
  Trader,
  TraderWindow,
  User,
} from "./types";

// Same origin: in development Vite proxies /api and /uploads to the backend, in production the host does.
export const API_BASE = "";

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function apiGet<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(API_BASE + path, { headers: { accept: "application/json" }, ...init });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError((body as { error?: string }).error ?? `request failed (${res.status})`, res.status, (body as { code?: string }).code);
  return body as T;
}

export async function apiPost<T>(path: string, data?: unknown): Promise<T> {
  const res = await fetch(API_BASE + path, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(data ?? {}),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError((body as { error?: string }).error ?? `request failed (${res.status})`, res.status, (body as { code?: string }).code);
  return body as T;
}

/** Uploads an image (token art, avatar, banner) and returns its URL. */
export async function uploadImage(file: File): Promise<string> {
  const form = new FormData();
  form.append("file", file);
  const send = () => fetch(`${API_BASE}/api/upload`, { method: "POST", body: form });
  const res = await send().catch(() => new Promise<Response>((ok, fail) => setTimeout(() => send().then(ok, fail), 1200)));
  const body = (await res.json().catch(() => ({}))) as { url?: string; error?: string; code?: string };
  if (!res.ok || !body.url) throw new ApiError(body.error ?? "upload failed", res.ok ? 502 : res.status, body.code);
  return body.url;
}

/** A small copy of an image our API serves (/img/<cid> for coin art, /uploads/... for avatars), for cards and rows. The
 *  API keeps two sizes, so this picks the one that covers `size` pixels; any other address comes back as it is. */
export function thumb(url: string | null | undefined, size: number): string {
  if (!url) return "";
  return /^\/(img|uploads)\//.test(url) ? `${url.split("?")[0]}?w=${size > 96 ? 480 : 96}` : url;
}

type Opts<T> = Omit<UseQueryOptions<T>, "queryKey" | "queryFn">;
const q = <T>(key: unknown[], path: string, opts?: Opts<T>) => useQuery<T>({ queryKey: key, queryFn: () => apiGet<T>(path), ...opts });

// ---------- site ----------
export const useStats = (opts?: Opts<Stats>) => q<Stats>(["stats"], "/api/stats", { refetchInterval: 12_000, ...opts });
export const useRecentTrades = (limit = 20, opts?: Opts<Trade[]>) =>
  q<Trade[]>(["trades-recent", limit], `/api/trades/recent?limit=${limit}`, { refetchInterval: 4_000, ...opts });

// OKB's dollar price. Our API reports it (from CoinGecko, in /api/stats); when it has none or doesn't answer, the
// browser asks CoinGecko itself, and failing that the last price seen here is used, so caps and volumes stay in dollars.
const COIN_USD_KEY = "xl-okb-usd";
const lastCoinUsd = () => {
  try {
    return Number(localStorage.getItem(COIN_USD_KEY)) || 0;
  } catch {
    return 0;
  }
};
async function coingeckoUsd(): Promise<number> {
  const r = await fetch("https://api.coingecko.com/api/v3/simple/price?ids=okb&vs_currencies=usd", { signal: AbortSignal.timeout(8000) });
  const usd = Number(((await r.json()) as { okb?: { usd?: number } }).okb?.usd);
  if (!(usd > 0)) throw new Error("no price");
  return usd;
}

/** OKB in dollars; 0 only when no price has ever been known. */
export function useCoinUsd(): number {
  const { data, isPending } = useStats();
  const api = data?.okbUsd ?? 0;
  const need = !api && !isPending;
  const { data: cg } = useQuery({
    queryKey: ["okb-usd"],
    queryFn: coingeckoUsd,
    enabled: need,
    staleTime: 300_000,
    refetchInterval: need ? 300_000 : false,
  });
  const usd = api || cg || 0;
  useEffect(() => {
    if (usd > 0)
      try {
        localStorage.setItem(COIN_USD_KEY, String(usd));
      } catch {}
  }, [usd]);
  return usd || lastCoinUsd();
}

/** A pair's token in dollars: OKB as useCoinUsd, any other as /api/stats prices it; 0 when unknown. */
export function useQuoteUsd(quote: string): number {
  const coin = useCoinUsd();
  const { data } = useStats();
  return quote === NETWORK.quote ? coin : (data?.pairs.find((p) => p.address === quote)?.usd ?? 0);
}

/** Formats an amount of OKB: in dollars when its price is known, else in OKB. */
export function useMoney() {
  const usd = useCoinUsd();
  return (okb: number | null | undefined) => (okb == null ? "—" : usd > 0 ? fmtUsd(okb * usd) : fmtOkb(okb));
}

// ---------- tokens ----------
export interface TokenListParams {
  sort?: TokenSort;
  filter?: TokenFilter;
  q?: string;
  limit?: number;
  offset?: number;
  /** Include a short price history per token (for sparklines). */
  spark?: boolean;
  /** Only tokens on this pair: its token's address. */
  quote?: string;
}
export const listQuery = (p: TokenListParams) => {
  const s = new URLSearchParams();
  s.set("sort", p.sort ?? "trending");
  s.set("filter", p.filter ?? "all");
  if (p.q) s.set("q", p.q);
  if (p.quote) s.set("quote", p.quote);
  if (p.spark) s.set("spark", "1");
  s.set("limit", String(p.limit ?? 50));
  s.set("offset", String(p.offset ?? 0));
  return s.toString();
};
export const useTokens = (p: TokenListParams, opts?: Opts<Token[]>) =>
  q<Token[]>(["tokens", p], `/api/tokens?${listQuery(p)}`, { refetchInterval: 10_000, placeholderData: (prev) => prev, ...opts });
/** Several tokens by address (a watchlist) with their price history, in the order given; ones still loading or not found
 *  are left out. */
export function useTokensByAddress(addresses: string[]) {
  const res = useQueries({
    queries: addresses.map((a) => ({ queryKey: ["token", a.toLowerCase(), "spark"], queryFn: () => apiGet<Token>(`/api/tokens/${a}?spark=1`), staleTime: 20_000, refetchInterval: 20_000 })),
  });
  return { data: res.map((r) => r.data).filter((x): x is Token => !!x), isLoading: res.some((r) => r.isLoading) && res.every((r) => !r.data) };
}
/** How many tokens match a filter, optionally narrowed by a search and a pair. */
export const useTokenCount = (filter: TokenFilter = "all", search?: string, quote?: string) => {
  const s = new URLSearchParams({ filter });
  if (search) s.set("q", search);
  if (quote) s.set("quote", quote);
  return q<{ total: number }>(["tokens-count", filter, search ?? "", quote ?? ""], `/api/tokens/count?${s}`, { refetchInterval: 30_000 });
};
export const useToken = (address: string | undefined, opts?: Opts<Token>) =>
  q<Token>(["token", address?.toLowerCase()], `/api/tokens/${address}`, { enabled: !!address, refetchInterval: 5_000, ...opts });
export const useTokenTrades = (address: string, limit = 100) =>
  q<Trade[]>(["token-trades", address.toLowerCase(), limit], `/api/tokens/${address}/trades?limit=${limit}`, { refetchInterval: 4_000 });
export const useTokenCandles = (address: string, interval: number) =>
  q<Candle[]>(["token-candles", address.toLowerCase(), interval], `/api/tokens/${address}/candles?interval=${interval}`, {
    refetchInterval: 10_000,
  });
export const useHolderStats = (address: string, filter: Exclude<HolderFilter, "following"> = "all") =>
  q<HolderStats>(["holder-stats", address.toLowerCase(), filter], `/api/tokens/${address.toLowerCase()}/holder-stats?filter=${filter}`, {
    refetchInterval: 15_000,
  });
export const useTokenCalls = (address: string) =>
  q<Call[]>(["token-calls", address.toLowerCase()], `/api/tokens/${address.toLowerCase()}/calls`, { refetchInterval: 15_000 });
/** Calls on a coin made on pump.fun and GMGN, newest first; nothing is asked while no source is connected. */
export function useOutsideCalls(address: string) {
  const on = (useStats().data?.callSources?.length ?? 0) > 0;
  const a = address.toLowerCase();
  return q<OutsideCalls>(["outside-calls", a], `/api/tokens/${a}/outside-calls`, { enabled: on, refetchInterval: 15_000 });
}
/** The newest calls of one of those sites over all our coins. */
export const useOutsideFeed = (source: OutsideCall["source"] | null) =>
  q<OutsideCalls>(["outside-feed", source], `/api/outside-calls?limit=100&source=${source}`, { enabled: !!source, refetchInterval: 15_000 });
/** What a coin's creator has earned, been paid and can still collect. */
export const useFeeClaims = (address: string, enabled = true) =>
  q<FeeClaims>(["fee-claims", address.toLowerCase()], `/api/tokens/${address}/fee-claims`, { enabled, refetchInterval: 20_000 });
/** What a dividend coin has paid its holders. */
export const useDividends = (address: string, enabled = true) =>
  q<Dividends>(["dividends", address.toLowerCase()], `/api/tokens/${address}/dividends`, { enabled, refetchInterval: 15_000 });
/** Coins burned with each collection of fees, oldest first. */
export const useBurns = (address: string, enabled = true) => q<Burn[]>(["burns", address.toLowerCase()], `/api/tokens/${address}/burns`, { enabled, refetchInterval: 30_000 });

// ---------- people ----------
export const useTraders = (window: TraderWindow, sort: "pnl" | "volume", offset = 0, limit = 50) =>
  q<Trader[]>(["traders", window, sort, offset, limit], `/api/traders?window=${window}&sort=${sort}&offset=${offset}&limit=${limit}`, {
    refetchInterval: 30_000,
    placeholderData: (prev) => prev,
  });
export const useTraderCount = (window: TraderWindow) =>
  q<{ total: number }>(["traders-count", window], `/api/traders/count?window=${window}`, { refetchInterval: 60_000 });
export const useUser = (address: string | undefined) =>
  q<User>(["user", address?.toLowerCase()], `/api/users/${address?.toLowerCase()}`, { enabled: !!address, refetchInterval: 15_000 });
export const useUserPnl = (address: string | undefined, window: TraderWindow) =>
  /** [time, profit and loss, value held] */
  q<{ points: [number, number, number][] }>(["user-pnl", address?.toLowerCase(), window], `/api/users/${address?.toLowerCase()}/pnl?window=${window}`, {
    enabled: !!address,
  });
/** Accepts an address or a profile's name. */
export const useProfile = (id: string | undefined) =>
  q<Profile>(["profile", id?.toLowerCase()], `/api/profiles/${id?.toLowerCase()}`, { enabled: !!id, retry: false });

// ---------- calls ----------
export const useCalls = () => q<Call[]>(["calls"], "/api/calls", { refetchInterval: 15_000 });
export const useCallKings = () => q<CallKings>(["calls-kings"], "/api/calls/kings", { refetchInterval: 30_000 });

// ---------- live updates ----------
// The backend pushes over one WebSocket at /api/ws. A client sends {sub: "<channel>"} for "tape" (every trade),
// "stats" or "token:<address>", and gets messages like {t: "tape", trades: [...]} or {t: "stats", stats: {...}}.
// Queries poll anyway; the socket only makes the page react the moment something happens.
export interface LiveMessage {
  t: string;
  trades?: Trade[];
  stats?: Partial<Stats>;
  [k: string]: unknown;
}
type Listener = (msg: LiveMessage) => void;
const channels = new Map<string, Set<Listener>>();
let socket: WebSocket | undefined;
let backoff = 1000;
let reconnect: ReturnType<typeof setTimeout> | undefined;

function connect() {
  if (socket || !channels.size || typeof WebSocket === "undefined") return;
  const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/ws`);
  socket = ws;
  ws.onopen = () => {
    backoff = 1000;
    for (const ch of channels.keys()) ws.send(JSON.stringify({ sub: ch }));
  };
  ws.onmessage = (e) => {
    let msg: LiveMessage;
    try {
      msg = JSON.parse(e.data as string);
    } catch {
      return;
    }
    for (const set of channels.values()) for (const fn of set) fn(msg);
  };
  ws.onerror = () => ws.close();
  ws.onclose = () => {
    socket = undefined;
    clearTimeout(reconnect);
    if (channels.size) reconnect = setTimeout(connect, (backoff = Math.min(backoff * 2, 15_000)) * (0.5 + Math.random()));
  };
}

/** Listens to a live channel for as long as the component is mounted. The listener sees every message: filter on msg.t. */
export function useLiveChannel(channel: string, onMessage: Listener, enabled = true) {
  const ref = useRef(onMessage);
  ref.current = onMessage;
  useEffect(() => {
    if (!enabled) return;
    const fn: Listener = (m) => ref.current(m);
    let set = channels.get(channel);
    if (!set) {
      channels.set(channel, (set = new Set()));
      if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ sub: channel }));
    }
    set.add(fn);
    connect();
    return () => {
      set.delete(fn);
      if (!set.size) channels.delete(channel);
    };
  }, [channel, enabled]);
}

/**
 * The recent-trades list, kept fresh by polling and by the live tape. onNew gets the trades that weren't there
 * before (initial = true for the first batch), oldest first, so a page can animate each one as it lands.
 */
export function useLiveTape(limit = 20, onNew?: (trades: Trade[], initial: boolean) => void) {
  const qc = useQueryClient();
  const res = useRecentTrades(limit);
  const seen = useRef(0);
  const cb = useRef(onNew);
  cb.current = onNew;
  useLiveChannel("tape", (m) => {
    if (m.t === "tape") qc.invalidateQueries({ queryKey: ["trades-recent", limit] });
  });
  useEffect(() => {
    const list = res.data;
    if (!list?.length) return;
    const first = seen.current === 0;
    const fresh = list.filter((x) => x.id > seen.current).sort((a, b) => a.id - b.id);
    seen.current = Math.max(seen.current, ...list.map((x) => x.id));
    if (fresh.length) cb.current?.(fresh, first);
  }, [res.data]);
  return res;
}

/** Refreshes the given queries whenever the channel pushes something. */
export function useLiveInvalidate(channel: string, keys: unknown[][], enabled = true) {
  const qc = useQueryClient();
  useLiveChannel(
    channel,
    () => {
      for (const k of keys) qc.invalidateQueries({ queryKey: k });
    },
    enabled,
  );
}
