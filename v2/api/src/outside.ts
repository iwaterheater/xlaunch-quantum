// Calls people make about our tokens elsewhere: callouts on pump.fun and call-outs on GMGN. The site shows them on a
// token's chart and in its Calls tab, next to our own (calls.ts).
//
// Each source is switched on by a key of its own (PUMP_API_KEY, GMGN_API_KEY); without the key it does not exist for the
// site. Only this server talks to them, and only reads.
//
// pump.fun (docs.pump.fun): the feed of new callouts on X Layer, asked every few seconds, and the older callouts of a
// token, asked when somebody looks at that token. Its terms let an application keep their data for 24 hours at most and
// ask not to tie wallets to people, so everything is asked for again or dropped in time, and the wallets their answers
// carry are not passed on. It is kept in memory; only a restart puts it into a file, which the next start reads and
// deletes, with every callout as old as it was.
//
// Instead of pump.fun's own API the same callouts can come through pumpfomo.com (PUMPFOMO_API_KEY), which counts credits:
// there is no feed then, only the list of one token. Every five minutes the server works out which of the tokens worth
// $5,000 and more to ask about, within a daily allowance; visitors get what is here. What is kept, and for how long, stays
// the same.
//
// GMGN (github.com/GMGNAI/gmgn-skills, "callout"): one feed for the whole chain, newest first, with no list per token.
// It is followed, and read back once a little at a time; the call-outs on our tokens are kept in SQLite.
//
// How a token did since a call and what the caller still holds change all the time, while an answer of theirs is read
// once: both are worked out here, from our own trades and balances.
import { createHash } from "node:crypto";
import { lookup } from "node:dns";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from "node:http";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import sharp from "sharp";
import { norm } from "./chain.ts";
import { PLATFORM_TOKEN } from "../../src/config/brand.ts";
import { SUPPLY } from "../../src/config/contracts.ts";
import { CONFIG } from "./config.ts";
import { all, db, get, getState, run, setState } from "./db.ts";
import { addr, HttpError, int, route } from "./http.ts";
import { coinUsd } from "./price.ts";
import { now, tokenByAddress } from "./views.ts";

export type OutsideSource = "pump" | "gmgn";
/** A call as the site gets it. Amounts are in dollars, as both sources give them. */
export interface OutsideCall {
  id: string;
  source: OutsideSource;
  token: string;
  /** The caller's name there, "" when they have none. */
  name: string;
  /** /img/who/<hash> (pump.fun), a picture on GMGN's own server, or "". */
  avatar: string;
  /** The caller's X username, when the source shows one. */
  x: string;
  /** The caller's X Layer wallet: GMGN names it, pump.fun's is not passed on. */
  wallet: string;
  /** GMGN: a wallet it lists as a KOL. pump.fun: a verified account, or a group. */
  tag: "" | "kol" | "verified" | "group";
  text: string;
  /** The same in English, when the source translates it and it was written in another language. */
  en?: string;
  mcap: number;
  likes: number | null;
  ts: number;
  /** Written by the caller later, under their own callout. Its market cap is worked out here: the source gives none. */
  more?: true;
}
/** With what we know ourselves. */
export interface OutsideCallNow extends OutsideCall {
  /** The best price since, over the price at the call; null without trades to tell. */
  peak: number | null;
  /** Dollars of the token the caller holds now; null when their wallet is not known. */
  holding: number | null;
}

export const SOURCES: OutsideSource[] = [...(CONFIG.pumpKey || CONFIG.pumpfomoKey ? (["pump"] as const) : []), ...(CONFIG.gmgnKey ? (["gmgn"] as const) : [])];

// ---------------------------------------------------------------------------------------------- asking a source

interface Answer {
  status: number;
  headers: IncomingHttpHeaders;
  text: string;
}
/** One request over IPv4 (GMGN refuses IPv6), read up to 4 MB. */
function http(url: string, o: { method?: string; headers: Record<string, string>; body?: string }): Promise<Answer> {
  return new Promise((ok, fail) => {
    const u = new URL(url);
    const req = (u.protocol === "http:" ? httpRequest : httpsRequest)(u, { method: o.method ?? "GET", family: 4, timeout: 15_000, headers: { accept: "application/json", "user-agent": "api-client/1.0", ...o.headers } }, (res) => {
      const parts: Buffer[] = [];
      let size = 0;
      res.on("data", (c: Buffer) => {
        size += c.length;
        if (size > 4 * 1024 * 1024) req.destroy(new Error("answer too large"));
        else parts.push(c);
      });
      res.on("end", () => ok({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(parts).toString("utf8") }));
      res.on("error", fail);
    });
    req.on("timeout", () => req.destroy(new Error("no answer in 15 s")));
    req.on("error", fail);
    req.end(o.body);
  });
}

/** Requests to one source: one at a time, `gapMs` apart, none while it told us to wait or turned the key down. */
class Source {
  /** What /api/health tells the operator. Never holds the key. */
  state = "not asked yet";
  private last: Promise<unknown> = Promise.resolve();
  private next = 0;
  private until = 0;
  /** The pause between requests: doubled by a "too many requests", easing back as answers come. */
  private gap: number;
  constructor(
    private readonly name: string,
    private readonly gapMs: number,
  ) {
    this.gap = gapMs;
  }

  get resting() {
    return this.until > Date.now();
  }

  private rest(ms: number, state: string) {
    this.until = Date.now() + ms;
    if (this.state !== state) console.error(`calls: ${this.name} ${state}`);
    this.state = state;
  }

  ask<T>(make: () => { url: string; method?: string; headers: Record<string, string>; body?: string }): Promise<T> {
    const job = this.last.then(async () => {
      if (this.resting) throw new Error(`${this.name}: ${this.state}`);
      const wait = this.next - Date.now();
      if (wait > 0) await new Promise((go) => setTimeout(go, wait));
      this.next = Date.now() + this.gap;
      const q = make();
      let a: Answer;
      try {
        a = await http(q.url, q);
      } catch (e) {
        this.rest(20_000, `did not answer (${(e as Error).message})`);
        throw e;
      }
      let body: { code?: unknown; data?: unknown; error?: unknown; message?: unknown; reset_at?: unknown } | null = null;
      try {
        body = JSON.parse(a.text);
      } catch {}
      if (a.status === 200 && body && (body.code === undefined || body.code === 0)) {
        if (this.state !== "ok") console.log(`calls: ${this.name} answers`);
        this.state = "ok";
        this.gap = Math.max(this.gapMs, this.gap * 0.97);
        return body as T;
      }
      const why = [body?.error, body?.message].filter((x) => typeof x === "string").join(": ").slice(0, 200);
      const said = `answered ${a.status}${why ? ` (${why})` : ""}`;
      if (a.status === 429 || a.status === 503) {
        const after = Number(a.headers["retry-after"]);
        const reset = Number(body?.reset_at ?? a.headers["x-ratelimit-reset"]);
        // asking before the time they name makes the pause longer (GMGN), hence the seconds on top
        const ms = after > 0 ? after * 1000 + 1000 : reset > 0 ? reset * 1000 - Date.now() + 3000 : 60_000;
        this.gap = Math.min(this.gap * 2, 20_000);
        this.rest(Math.min(Math.max(ms, 2000), 6 * 3600_000), said);
      } else if (a.status === 401 || a.status === 402 || a.status === 403) this.rest(10 * 60_000, said);
      else this.rest(20_000, said);
      throw new Error(`${this.name} ${said}`);
    });
    this.last = job.catch(() => {});
    return job;
  }
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, max) : "");
const amount = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const handle = (v: unknown) => (/^@?(\w{1,30})$/.exec(typeof v === "string" ? v.trim() : "")?.[1] ?? "");

// ---------------------------------------------------------------------------------------------- callers' pictures

// pump.fun's pictures live on many servers. They pass through this one, 96 px wide, so a visitor's address is not handed
// around; only addresses a source gave us are fetched, over https and never from an inner network, and they stay in
// memory for as long as the rest. GMGN keeps its own on one server that answers browsers only, so those are left to the
// visitor's browser.

const GMGN_FACES = "https://gmgnstatic.com/";

const KEEP_MS = 23 * 3600_000;
const FACES = 4000;
const faces = new Map<string, { url: string; at: number; data?: Buffer; job?: Promise<Buffer> }>();

function faceOf(url: unknown): string {
  if (typeof url !== "string" || url.length > 600 || !/^https:\/\//i.test(url)) return "";
  const id = createHash("sha256").update(url).digest("hex").slice(0, 32);
  const had = faces.get(id);
  if (had && Date.now() - had.at < KEEP_MS) return `/img/who/${id}`;
  faces.delete(id);
  faces.set(id, { url, at: Date.now() });
  while (faces.size > FACES) faces.delete(faces.keys().next().value!);
  return `/img/who/${id}`;
}

const inner = new BlockList();
for (const [a, n] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const) inner.addSubnet(a, n, "ipv4");
const publicOnly = ((host: string, o: { all?: boolean }, cb: (e: Error | null, a?: unknown, f?: number) => void) =>
  lookup(host, { all: true, family: 4 }, (e, list) => {
    if (e) return cb(e);
    const ok = list.filter((x) => !inner.check(x.address, "ipv4"));
    if (!ok.length) return cb(new Error("not a public address"));
    if (o.all) cb(null, ok);
    else cb(null, ok[0].address, ok[0].family);
  })) as unknown as LookupFunction;

function fetchPicture(url: string, hops = 3): Promise<Buffer> {
  return new Promise((ok, fail) => {
    const u = new URL(url);
    // a bare address would skip the lookup above
    if (u.protocol !== "https:" || (u.port && u.port !== "443") || isIP(u.hostname.replace(/^\[|\]$/g, ""))) return fail(new Error("address not allowed"));
    const req = httpsRequest(u, { family: 4, lookup: publicOnly, timeout: 8000, headers: { accept: "image/*", "user-agent": "api-client/1.0" } }, (res) => {
      const to = res.headers.location;
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && to && hops > 0) {
        res.resume();
        return ok(fetchPicture(new URL(to, u).href, hops - 1));
      }
      if (res.statusCode !== 200) return req.destroy(new Error(`answered ${res.statusCode}`));
      const parts: Buffer[] = [];
      let size = 0;
      res.on("data", (c: Buffer) => {
        size += c.length;
        if (size > 6 * 1024 * 1024) req.destroy(new Error("too large"));
        else parts.push(c);
      });
      res.on("end", () => ok(Buffer.concat(parts)));
      res.on("error", fail);
    });
    req.on("timeout", () => req.destroy(new Error("no answer")));
    req.on("error", fail);
    req.end();
  });
}

/** Pictures being fetched and resized at once. */
let making = 0;
const waiting: (() => void)[] = [];
async function make(url: string): Promise<Buffer> {
  if (making >= 6) await new Promise<void>((go) => waiting.push(go));
  making++;
  try {
    const b = await fetchPicture(url);
    return await sharp(b, { limitInputPixels: 40_000_000 }).rotate().resize({ width: 96, height: 96, fit: "cover" }).webp({ quality: 80 }).toBuffer();
  } finally {
    making--;
    waiting.shift()?.();
  }
}

/** GET /img/who/<hash>. */
export async function serveFace(id: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const f = /^[0-9a-f]{32}$/.test(id) ? faces.get(id) : undefined;
  try {
    if (!f) throw new Error("unknown");
    // a failed one is not tried again for a minute
    f.data ??= await (f.job ??= make(f.url).finally(() => setTimeout(() => (f.job = undefined), 60_000).unref()));
    res.writeHead(200, {
      "content-type": "image/webp",
      "content-length": f.data.length,
      "cache-control": "public, max-age=43200",
      "x-content-type-options": "nosniff",
    });
    res.end(req.method === "HEAD" ? undefined : f.data);
  } catch {
    res.writeHead(404, { "content-type": "text/plain", "cache-control": "public, max-age=60" }).end("no picture");
  }
}

// ---------------------------------------------------------------------------------------------- pump.fun

const PUMP_CHAIN = "eip155:196";
/** How often the feed of new callouts is asked for, and how long a token's own list is good for. */
const PUMP_FEED_MS = 12_000;
const PUMP_TOKEN_MS = 10 * 60_000;
const pump = new Source("pump.fun", 550);
const pumpAsk = <T>(path: string, body?: unknown) =>
  pump.ask<T>(() => ({
    url: `${CONFIG.pumpUrl}${path}`,
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${CONFIG.pumpKey}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));

/** token -> callout id -> the call and when it was last read. */
const pumpCalls = new Map<string, Map<string, { call: OutsideCall; at: number }>>();
const keep = (call: OutsideCall) => {
  let m = pumpCalls.get(call.token);
  if (!m) pumpCalls.set(call.token, (m = new Map()));
  m.set(call.id, { call, at: Date.now() });
};

interface FeedCard {
  coinMint?: string;
  position?: {
    userName?: string;
    profileImage?: string | null;
    isVerified?: boolean;
    verifiedBadgeVisible?: boolean;
    accountKind?: string;
    xUsername?: string | null;
    callout?: { calloutId?: string; calledOutAtMcap?: number; thesis?: string | null; calloutTimestamp?: string | null; likes?: number } | null;
  } | null;
}

/** Reads the newest callouts on X Layer, page by page until one we have already seen. */
let seen = new Set<string>();
async function pumpFeed() {
  const fresh: string[] = [];
  let page = "";
  for (let i = 0; i < 20; i++) {
    const r = await pumpAsk<{ coins?: FeedCard[]; nextPageToken?: string }>(`/home-feed/new?chain=xlayer&pageSize=50${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`);
    let known = false;
    for (const c of r.coins ?? []) {
      const p = c.position;
      const k = p?.callout;
      if (!p || !k?.calloutId) continue;
      if (seen.has(k.calloutId)) {
        known = true;
        continue;
      }
      const token = norm(c.coinMint);
      const ts = Math.floor(Date.parse(k.calloutTimestamp ?? "") / 1000);
      const ours = !!token && !!tokenByAddress(token);
      // a token launched this minute may not have reached us yet: such a callout is looked at again
      if (ours || !(ts > now() - 180)) fresh.push(k.calloutId);
      if (!ours || !(ts > 0)) continue;
      keep({
        id: `pump:${k.calloutId}`,
        source: "pump",
        token,
        name: str(p.userName, 60),
        avatar: faceOf(p.profileImage),
        x: handle(p.xUsername),
        wallet: "",
        tag: p.accountKind === "group" ? "group" : p.isVerified && p.verifiedBadgeVisible ? "verified" : "",
        text: str(k.thesis, 1000),
        mcap: amount(k.calledOutAtMcap),
        likes: k.likes ?? null,
        ts,
      });
    }
    page = r.nextPageToken ?? "";
    if (known || !page) break;
  }
  // newest first, and no more than a day of X Layer's callouts
  if (fresh.length) seen = new Set([...fresh, ...seen].slice(0, 5000));
}

interface CoinCallout {
  calloutId?: string;
  userId?: string;
  marketCap?: number;
  createdAt?: number;
  thesis?: string;
  likes?: number;
}
interface PumpUser {
  address?: string;
  userId?: string;
  username?: string | null;
  profile_image?: string | null;
  x_username?: string | null;
  kind?: string;
  is_banned?: boolean;
}

const asked = new Map<string, { at: number; job: Promise<void> | null }>();
/** A token's callouts of all time, asked when its page is open and the last answer is old. */
function pumpToken(token: string): Promise<void> {
  // these are read on the server's own time (fomoFeed): a visit costs nothing
  if (CONFIG.pumpfomoKey) return Promise.resolve();
  const had = asked.get(token);
  if (had?.job) return had.job;
  if ((had && Date.now() - had.at < PUMP_TOKEN_MS) || pump.resting) return Promise.resolve();
  const job = (async () => {
    const r = await pumpAsk<{ callouts?: CoinCallout[] }>(`/callout/coin/${token}?chain=${encodeURIComponent(PUMP_CHAIN)}&limit=100`);
    const rows = (r.callouts ?? []).filter((c) => c.calloutId && amount(c.createdAt));
    const ids = [...new Set(rows.map((c) => c.userId).filter((x): x is string => !!x))].slice(0, 100);
    const users = new Map<string, PumpUser>();
    if (ids.length) {
      const list = await pumpAsk<PumpUser[]>("/users/batch", { addresses: ids });
      for (const u of Array.isArray(list) ? list : []) for (const k of [u.address, u.userId]) if (k) users.set(k.toLowerCase(), u);
    }
    const before = pumpCalls.get(token);
    // what the list no longer has was removed over there, unless the feed brought it in the last minutes
    const kept = [...(before ?? [])].filter(([, x]) => Date.now() - x.call.ts * 1000 < 15 * 60_000);
    pumpCalls.set(token, new Map(kept));
    for (const c of rows) {
      const id = `pump:${c.calloutId}`;
      const u = users.get((c.userId ?? "").toLowerCase());
      if (u?.is_banned) continue;
      const old = before?.get(id)?.call;
      keep({
        id,
        source: "pump",
        token,
        name: str(u?.username, 60) || old?.name || "",
        avatar: faceOf(u?.profile_image) || old?.avatar || "",
        x: handle(u?.x_username) || old?.x || "",
        wallet: "",
        tag: u?.kind === "group" ? "group" : (old?.tag ?? ""),
        text: str(c.thesis, 1000),
        mcap: amount(c.marketCap),
        likes: c.likes ?? null,
        ts: Math.floor(c.createdAt! / 1000),
      });
    }
  })()
    .catch(() => {})
    .finally(() => asked.set(token, { at: Date.now(), job: null }));
  asked.set(token, { at: had?.at ?? 0, job });
  return job;
}

// ---- the same callouts through pumpfomo

const fomo = new Source("pumpfomo", 600);
/** Credits a page of 100 callouts costs, and how many pages of a token are read: the site shows no more than 400 calls. */
const FOMO_PAGE = 4;
const FOMO_PAGES = 4;
/** The older pages are read again before what they gave has to be dropped (KEEP_MS). */
const FOMO_FULL_MS = 20 * 3600_000;

/** Credits spent since midnight UTC: in all, on our own token's lists, on follow-ups; survives a restart. */
function fomoSpent(add = 0, on: "" | "own" | "more" = ""): { all: number; own: number; more: number } {
  const day = new Date().toISOString().slice(0, 10);
  const [d, a, o, m] = (getState("pumpfomo_spent") ?? "").split(" ");
  const spent = d === day ? { all: Number(a) || 0, own: Number(o) || 0, more: Number(m) || 0 } : { all: 0, own: 0, more: 0 };
  if (add) {
    spent.all += add;
    if (on) spent[on] += add;
    setState("pumpfomo_spent", `${day} ${spent.all} ${spent.own} ${spent.more}`);
  }
  return spent;
}
/** The part of the day's credits for follow-ups; the lists of callouts have the rest. */
const FOMO_MORE = 0.25;
/** How much of a day's credits is open by now: a tenth at midnight, then evenly. */
const fomoOpen = (daily: number, at: number) => daily * (0.1 + (0.9 * (at % 86_400_000)) / 86_400_000);
const isOwn = (token: string) => token === PLATFORM_TOKEN.toLowerCase();
/** Only tokens worth this many dollars are asked about, and our own. */
const FOMO_MCAP = 5000;
/** And only with this many trades: a price can be set by a single one, and none with fewer had callouts. */
const FOMO_TRADES = 50;
/** How often it is worked out whose callouts to ask for. That is free; only the asking costs. */
const FOMO_STEP_MS = 5 * 60_000;
/** Buys since the last look that make a token due early: callouts come in busy times, though half of them without a buy. */
const FOMO_BUYS = 5;

/** What is known of a token when choosing: when it was last read, what the next read costs, buys since then. */
export interface FomoWatch {
  token: string;
  own: boolean;
  at: number;
  cost: number;
  buys: number;
}
/**
 * Whose callouts to ask for now. The day's credits open evenly, a tenth of them at midnight: what quiet hours leave is
 * there for busy ones. A token is due after 5 buys, or when half as long again has passed as the allowance would let
 * all of them wait; so the more credits a day, the more often, up to every step. Never read comes first, then who waits
 * longest, our own token's wait counting twice.
 */
export function fomoDue(list: FomoWatch[], spent: number, daily = CONFIG.pumpfomoDaily * (1 - FOMO_MORE), at = Date.now()): string[] {
  const open = fomoOpen(daily, at);
  const quiet = (1.5 * 86_400_000 * FOMO_PAGE * list.length) / daily;
  const waits = (w: FomoWatch) => (at - w.at) * (w.own ? 2 : 1);
  const due = list
    .filter((w) => w.buys >= FOMO_BUYS || at - w.at + FOMO_STEP_MS / 2 >= quiet)
    .sort((a, b) => Number(!b.at) - Number(!a.at) || waits(b) - waits(a));
  const out: string[] = [];
  for (const w of due) {
    // a token never read may take from the rest of the day: nothing where there are hundreds is worse than late
    // and nobody goes ahead of one that waits for credits: cheap looks at the others would keep it waiting all day
    if (spent + w.cost > (w.at ? open : daily)) break;
    spent += w.cost;
    out.push(w.token);
  }
  return out;
}
function fomoWatched(): FomoWatch[] {
  // pump.fun does not find a dividend token that is still on its curve
  const rows = all<{ address: string }>(
    `SELECT address FROM tokens t WHERE address = ? OR (hidden = 0 AND (kind != 'tax' OR graduated = 1) AND price * ? >= ?
       AND (SELECT COUNT(*) FROM trades WHERE token = t.address) >= ?)`,
    PLATFORM_TOKEN.toLowerCase(),
    SUPPLY * coinUsd(),
    FOMO_MCAP,
    FOMO_TRADES,
  );
  return rows.map(({ address: token }) => {
    const had = fomoAsked.get(token);
    const at = had?.at ?? 0;
    return {
      token,
      own: isOwn(token),
      at,
      // the older pages are due too: as many as there were
      cost: at && Date.now() - had!.full > FOMO_FULL_MS ? FOMO_PAGE * Math.min(FOMO_PAGES, Math.ceil(Math.max(1, [...(pumpCalls.get(token)?.values() ?? [])].filter((x) => !x.call.more).length) / 100)) : FOMO_PAGE,
      buys: get<{ n: number }>("SELECT COUNT(*) n FROM trades WHERE token = ? AND is_buy = 1 AND ts > ?", token, Math.floor(at / 1000))?.n ?? 0,
    };
  });
}
async function fomoFeed() {
  const watched = fomoWatched();
  const spent = fomoSpent();
  for (const token of fomoDue(watched, spent.all - spent.more)) {
    if (fomo.resting) return;
    await fomoToken(token);
  }
  const on = new Set(watched.map((w) => w.token));
  for (const id of fomoMoreDue([...threads].filter(([, x]) => on.has(x.token)).map(([id, x]) => ({ id, ...x })), fomoSpent().more)) {
    if (fomo.resting || fomoSpent().all + MORE_COST > CONFIG.pumpfomoDaily) return;
    await fomoMore(id);
  }
}

// What callers add under their own callouts. GMGN draws each of these on the chart like a callout; pump.fun's list only
// says how many answers a callout has, and reading them is a request, and credits, per callout.

const MORE_COST = 2;
/** Follow-ups this young are shown. Older ones would have to be read again every day, as nothing is kept for longer. */
const MORE_S = 3 * 86400;
/** A caller who wrote lately is looked at again after this long, even if the count has not moved. */
const MORE_AGAIN_MS = 10 * 3600_000;

/** Answers under a callout: how many the list counts, how many it did when they were read, when that was, and the
 *  newest one by the caller. */
export interface Thread {
  token: string;
  count: number;
  read: number;
  at: number;
  last: number;
}
/** callout id -> its answers; only callouts that have some. */
const threads = new Map<string, Thread>();

/** Which callouts to read the answers of now: first where the count moved, then callers who write a lot and were not
 *  read yet, or wrote lately and are due again. */
export function fomoMoreDue(list: (Thread & { id: string })[], spent: number, daily = CONFIG.pumpfomoDaily * FOMO_MORE, at = Date.now()): string[] {
  const weight = (x: Thread) => {
    if (!x.at) return 0.9 + Math.min(x.count, 20) / 20;
    if (x.count !== x.read) return 3;
    const age = (at - x.at) / MORE_AGAIN_MS;
    return x.last > at / 1000 - MORE_S && age >= 1 ? Math.min(age, 2.5) : 0;
  };
  return list
    .map((x) => ({ id: x.id, w: weight(x) }))
    .filter((x) => x.w > 0)
    .sort((a, b) => b.w - a.w)
    .slice(0, Math.max(0, Math.floor((fomoOpen(daily, at) - spent) / MORE_COST)))
    .map((x) => x.id);
}

interface FomoReply {
  id?: string;
  content?: string | null;
  createdAt?: string;
  likeCount?: number;
  userName?: string | null;
  profileImage?: string | null;
  accountKind?: string;
  parentMessageId?: string | null;
  tombstone?: unknown;
}
/** Drops the follow-ups we hold under a callout. */
function dropMore(token: string, id: string) {
  const have = pumpCalls.get(token);
  for (const k of have?.keys() ?? []) if (k.startsWith(`pump:${id}/`)) have!.delete(k);
}
async function fomoMore(id: string) {
  const x = threads.get(id);
  if (!x) return;
  const count = x.count;
  try {
    const r = await fomo.ask<{ data?: { replies?: FomoReply[] } }>(() => ({
      url: `${CONFIG.pumpfomoUrl}/pump/callouts/${encodeURIComponent(id)}/replies?authorOnly=true`,
      headers: { authorization: `Bearer ${CONFIG.pumpfomoKey}` },
    }));
    fomoSpent(MORE_COST, "more");
    dropMore(x.token, id);
    // answers the caller gave to others are not calls
    const rows = (r.data?.replies ?? []).flatMap((q) => {
      const ts = Math.floor(Date.parse(q.createdAt ?? "") / 1000);
      return q.id && !q.parentMessageId && !q.tombstone && ts > 0 ? [{ q, ts }] : [];
    });
    for (const { q, ts } of rows)
      if (ts > now() - MORE_S && str(q.content, 1000))
        keep({
          id: `pump:${id}/${q.id}`,
          source: "pump",
          token: x.token,
          name: str(q.userName, 60),
          avatar: faceOf(q.profileImage),
          x: "",
          wallet: "",
          tag: q.accountKind === "group" ? "group" : "",
          text: str(q.content, 1000),
          mcap: 0,
          likes: q.likeCount ?? null,
          ts,
          more: true,
        });
    Object.assign(x, { read: count, at: Date.now(), last: Math.max(0, ...rows.map((y) => y.ts)) });
  } catch {
    // the source itself pauses, and the next step asks again
  }
}

interface FomoCallout extends CoinCallout {
  replyCount?: number;
  evmChain?: string | null;
  author?: { userName?: string | null; profileImage?: string | null; accountKind?: string } | null;
}
const fomoAsked = new Map<string, { at: number; full: number; job: Promise<void> | null }>();
function fomoToken(token: string): Promise<void> {
  const had = fomoAsked.get(token);
  if (had?.job) return had.job;
  // a refusal leaves both as they were: the source itself pauses, and the next step asks again
  let at = had?.at ?? 0;
  let full = had?.full ?? 0;
  const job = (async () => {
    const whole = Date.now() - full > FOMO_FULL_MS;
    let page = "";
    let i = 0;
    for (; i < FOMO_PAGES && fomoSpent().all + FOMO_PAGE <= CONFIG.pumpfomoDaily; i++) {
      const r = await fomo.ask<{ data?: { callouts?: FomoCallout[]; nextPageToken?: string } }>(() => ({
        url: `${CONFIG.pumpfomoUrl}/pump/coins/${token}/callouts?limit=100${page ? `&cursor=${encodeURIComponent(page)}` : ""}`,
        headers: { authorization: `Bearer ${CONFIG.pumpfomoKey}` },
      }));
      fomoSpent(FOMO_PAGE, isOwn(token) ? "own" : "");
      at = Date.now();
      const rows = (r.data?.callouts ?? []).filter((c) => c.calloutId && amount(c.createdAt) && (!c.evmChain || c.evmChain === PUMP_CHAIN));
      page = r.data?.nextPageToken ?? "";
      const have = pumpCalls.get(token);
      const ids = new Set(rows.map((c) => `pump:${c.calloutId}`));
      const known = [...ids].some((id) => have?.has(id));
      // the first page is newest first: what we had from its time on and it no longer has was removed over there
      if (!i && have) {
        const from = page && rows.length ? Math.floor(rows.at(-1)!.createdAt! / 1000) : -1;
        for (const [id, x] of have)
          if (!x.call.more && x.call.ts > from && !ids.has(id)) {
            have.delete(id);
            threads.delete(id.slice(5));
            dropMore(token, id.slice(5));
          }
      }
      for (const c of rows) {
        const had = threads.get(c.calloutId!);
        if (had) had.count = c.replyCount ?? 0;
        else if (c.replyCount) threads.set(c.calloutId!, { token, count: c.replyCount, read: 0, at: 0, last: 0 });
        keep({
          id: `pump:${c.calloutId}`,
          source: "pump",
          token,
          name: str(c.author?.userName, 60),
          avatar: faceOf(c.author?.profileImage),
          x: "",
          wallet: "",
          tag: c.author?.accountKind === "group" ? "group" : "",
          text: str(c.thesis, 1000),
          mcap: amount(c.marketCap),
          likes: c.likes ?? null,
          ts: Math.floor(c.createdAt! / 1000),
        });
      }
      if (!page || (!whole && known)) break;
    }
    // cut short by the allowance: the older pages are still to be read
    if (whole && (!page || i >= FOMO_PAGES)) full = Date.now();
  })()
    .catch(() => {})
    .finally(() => fomoAsked.set(token, { at, full, job: null }));
  fomoAsked.set(token, { at, full, job });
  return job;
}

/** Drops what is older than the terms allow to keep. */
function forget() {
  const old = Date.now() - KEEP_MS;
  for (const [token, m] of pumpCalls) {
    for (const [id, x] of m) if (x.at < old) m.delete(id);
    if (!m.size) pumpCalls.delete(token);
  }
  for (const [id, x] of threads) if (!pumpCalls.get(x.token)?.has(`pump:${id}`)) threads.delete(id);
  for (const [id, f] of faces) if (f.at < old) faces.delete(id);
  for (const m of [asked, fomoAsked]) for (const [token, a] of m) if (!a.job && a.at < old) m.delete(token);
}

const HANDOVER = `${CONFIG.dataDir}/pump-calls.json`;
/** For a restart: what is in memory goes to the next process. Without it every token would cost its credits again, and
 *  would show nothing until the day's allowance opens. */
export function saveOutside() {
  if (!SOURCES.includes("pump")) return;
  forget();
  const used = new Set([...pumpCalls.values()].flatMap((m) => [...m.values()].map((x) => x.call.avatar.slice(9))));
  const v = {
    calls: [...pumpCalls].map(([token, m]) => [token, [...m.values()]]),
    asked: [...fomoAsked].map(([token, a]) => [token, a.at, a.full]),
    threads: [...threads],
    faces: [...faces].filter(([id]) => used.has(id)).map(([id, f]) => [id, f.url, f.at]),
  };
  writeFileSync(HANDOVER, JSON.stringify(v), { mode: 0o600 });
}
function takeOver() {
  if (!existsSync(HANDOVER)) return;
  try {
    const v = JSON.parse(readFileSync(HANDOVER, "utf8")) as { calls: [string, { call: OutsideCall; at: number }[]][]; asked: [string, number, number][]; threads?: [string, Thread][]; faces: [string, string, number][] };
    for (const [token, list] of v.calls) pumpCalls.set(token, new Map(list.map((x) => [x.call.id, x])));
    // without the threads all pages are due again: only the list tells which callouts have answers
    for (const [token, at, full] of v.asked) fomoAsked.set(token, { at, full: v.threads ? full : 0, job: null });
    for (const [id, x] of v.threads ?? []) threads.set(id, x);
    for (const [id, url, at] of v.faces) faces.set(id, { url, at });
  } catch (e) {
    console.error("calls: the last run's callouts can't be read:", (e as Error).message);
  }
  rmSync(HANDOVER, { force: true });
  forget();
}

// ---------------------------------------------------------------------------------------------- GMGN

/** How often the feed is asked for new ones; a free plan allows about one request a second and bans for pushing it. */
const GMGN_FEED_MS = 20_000;
/** How far back the feed is read the first time, and how long its call-outs stay. */
const GMGN_BACK_S = 90 * 86400;
const GMGN_KEEP_S = 180 * 86400;
const gmgn = new Source("GMGN", 2500);

db.exec(`
CREATE TABLE IF NOT EXISTS gmgn_calls (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL,
  wallet TEXT NOT NULL,
  name TEXT NOT NULL,
  x TEXT NOT NULL,
  avatar TEXT NOT NULL,
  kol INTEGER NOT NULL,
  text TEXT NOT NULL,
  en TEXT NOT NULL,
  mcap REAL NOT NULL,
  likes INTEGER NOT NULL,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS gmgn_calls_token ON gmgn_calls (token, ts);
CREATE INDEX IF NOT EXISTS gmgn_calls_ts ON gmgn_calls (ts);
`);

interface GmgnRow {
  id: string;
  token: string;
  wallet: string;
  name: string;
  x: string;
  avatar: string;
  kol: number;
  text: string;
  en: string;
  mcap: number;
  likes: number;
  ts: number;
}
/** The fields of a record we use; it has some fifty. */
interface GmgnRecord {
  ulid?: string;
  call_wallet?: string;
  call_token?: string;
  call_mc?: string;
  call_thesis?: { source_content?: string; translation_content?: { en?: string } | null } | null;
  create_time?: number;
  is_kol?: boolean;
  display_name?: string;
  twitter_name?: string;
  twitter_username?: string;
  wallet_avatar?: string;
  profile_image_url?: string;
  like_count?: number;
}
const gmgnFace = (c: GmgnRecord) => [c.wallet_avatar, c.profile_image_url].find((u) => typeof u === "string" && u.length < 300 && u.startsWith(GMGN_FACES)) ?? "";
/** Written in another script than Latin, so that most readers here need the translation. */
const foreign = (text: string) => /[\u0400-\u04ff\u0590-\u06ff\u0e00-\u0e7f\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(text);

/** One page of the chain's feed. Keeps the call-outs on our tokens; tells whether any of them was here already. */
async function gmgnPage(page: string) {
  const r = await gmgn.ask<{ data?: { list?: GmgnRecord[]; next_page_token?: string } }>(() => ({
    url: `${CONFIG.gmgnUrl}/v1/callout/global?${new URLSearchParams({ timestamp: String(Math.floor(Date.now() / 1000)), client_id: crypto.randomUUID() })}`,
    method: "POST",
    headers: { "x-apikey": CONFIG.gmgnKey, "content-type": "application/json" },
    body: JSON.stringify({ chains: ["xlayer"], limit: 50, ...(page ? { page_token: page } : {}) }),
  }));
  const list = r.data?.list ?? [];
  let known = false;
  let oldest = Infinity;
  for (const c of list) {
    const token = norm(c.call_token);
    const ts = Math.floor(amount(c.create_time) / 1000);
    if (ts) oldest = Math.min(oldest, ts);
    if (!c.ulid || !token || !ts || !tokenByAddress(token)) continue;
    const x = handle(c.twitter_username);
    const text = str(c.call_thesis?.source_content, 1000);
    const en = str(c.call_thesis?.translation_content?.en, 1000);
    const done = run(
      `INSERT INTO gmgn_calls (id, token, wallet, name, x, avatar, kol, text, en, mcap, likes, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO NOTHING`,
      str(c.ulid, 60),
      token,
      norm(c.call_wallet),
      str(c.display_name, 60) || str(c.twitter_name, 60) || (x && `@${x}`),
      x,
      gmgnFace(c),
      c.is_kol ? 1 : 0,
      text,
      foreign(text) && en !== text ? en : "",
      amount(c.call_mc),
      Math.floor(amount(c.like_count)),
      ts,
    );
    if (!Number(done.changes)) known = true;
  }
  return { next: list.length ? (r.data?.next_page_token ?? "") : "", known, oldest };
}

/** Where reading the older part of the feed stands: from the newest page of this run to where the last run stopped. */
let back: { page: string; until: number } | null = null;
let started = false;
/** The newest call-outs, then, while there is a gap behind them, a few pages of it. A refusal only delays the rest. */
async function gmgnFeed() {
  const at = now();
  let p = await gmgnPage("");
  if (!started) {
    started = true;
    const until = Math.max(at - GMGN_BACK_S, Number(getState("gmgn_read_to") ?? 0) - 600);
    if (p.next && p.oldest > until) back = { page: p.next, until };
  } else
    // more than a page since the last look
    for (let i = 0; i < 10 && p.next && !p.known && p.oldest > at - (3 * GMGN_FEED_MS) / 1000; i++) p = await gmgnPage(p.next);
  for (let i = 0; back && i < 6; i++) {
    const b = await gmgnPage(back.page);
    back = b.next && b.oldest > back.until ? { page: b.next, until: back.until } : null;
  }
  if (!back) setState("gmgn_read_to", at);
}
const gmgnOut = (r: GmgnRow): OutsideCall => ({
  id: `gmgn:${r.id}`,
  source: "gmgn",
  token: r.token,
  name: r.name,
  avatar: r.avatar,
  x: r.x,
  wallet: r.wallet,
  tag: r.kol ? "kol" : "",
  text: r.text,
  ...(r.en ? { en: r.en } : {}),
  mcap: r.mcap,
  likes: r.likes || null,
  ts: r.ts,
});

// ---------------------------------------------------------------------------------------------- since the call

/** A token's trades as times, prices and the best price from each on, until a newer trade comes. */
const paths = new Map<string, { last: number; ts: number[]; price: number[]; best: number[] }>();
function pathOf(token: string) {
  const last = get<{ id: number | null }>("SELECT MAX(id) AS id FROM trades WHERE token = ?", token)?.id ?? 0;
  const had = paths.get(token);
  if (had?.last === last) return had;
  const rows = all<{ ts: number; price: number }>("SELECT ts, price FROM trades WHERE token = ? AND price > 0 ORDER BY ts, id", token);
  const p = { last, ts: rows.map((r) => r.ts), price: rows.map((r) => r.price), best: new Array<number>(rows.length) };
  for (let i = rows.length - 1, m = 0; i >= 0; i--) p.best[i] = m = Math.max(m, p.price[i]);
  paths.delete(token);
  paths.set(token, p);
  if (paths.size > 60) paths.delete(paths.keys().next().value!);
  return p;
}
function withNow(c: OutsideCall): OutsideCallNow {
  const p = pathOf(c.token);
  // the first trade after the call; the price at the call is the one before it
  let lo = 0;
  let hi = p.ts.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (p.ts[mid] <= c.ts) lo = mid + 1;
    else hi = mid;
  }
  const t = tokenByAddress(c.token);
  const at = lo > 0 ? p.price[lo - 1] : (t?.initial_price ?? 0) || p.price[0];
  const peak = at > 0 ? Math.max(1, lo < p.best.length ? p.best[lo] / at : 1) : null;
  const held = c.wallet ? (get<{ balance: number }>("SELECT balance FROM balances WHERE token = ? AND holder = ?", c.token, c.wallet)?.balance ?? 0) : null;
  return { ...c, mcap: c.more ? (at || 0) * SUPPLY * coinUsd() : c.mcap, peak, holding: held === null || !t || !(coinUsd() > 0) ? null : held * t.price * coinUsd() };
}

// ---------------------------------------------------------------------------------------------- what the site asks for

route("GET", "/api/tokens/:a/outside-calls", async (r) => {
  const token = addr(r.params.a);
  if (!tokenByAddress(token)) throw new HttpError(404, "token not found", "not-found");
  if (!SOURCES.length) return { sources: SOURCES, calls: [] };
  // the first visitor of a token waits a moment for its older callouts, the rest get what is here
  if (SOURCES.includes("pump")) await Promise.race([pumpToken(token), new Promise((go) => setTimeout(go, pumpCalls.has(token) ? 0 : 3500))]);
  const list = [...(pumpCalls.get(token)?.values() ?? [])].map((x) => x.call);
  if (CONFIG.gmgnKey) list.push(...all<GmgnRow>("SELECT * FROM gmgn_calls WHERE token = ? ORDER BY ts DESC LIMIT 300", token).map(gmgnOut));
  return { sources: SOURCES, calls: list.sort((a, b) => b.ts - a.ts).slice(0, 600).map(withNow) };
});

/** The newest of them over all tokens, for the page of calls. */
route("GET", "/api/outside-calls", (r) => {
  const limit = int(r.query.get("limit"), 50, 1, 100);
  const only = r.query.get("source");
  const list = only === "gmgn" ? [] : [...pumpCalls.values()].flatMap((m) => [...m.values()].map((x) => x.call));
  if (CONFIG.gmgnKey && only !== "pump") list.push(...all<GmgnRow>("SELECT * FROM gmgn_calls ORDER BY ts DESC LIMIT ?", limit).map(gmgnOut));
  const calls = list
    .sort((a, b) => b.ts - a.ts)
    .flatMap((c) => {
      const t = tokenByAddress(c.token);
      return t && !t.hidden ? [{ ...c, symbol: t.symbol, token_name: t.name, image: t.image, mcap_now: t.price * SUPPLY }] : [];
    })
    .slice(0, limit)
    .map((c) => ({ ...c, ...withNow(c) }));
  return { sources: SOURCES, calls };
});

/** For the operator: whether each source answers. */
export const outsideState = () => ({ pump: CONFIG.pumpfomoKey ? `pumpfomo: ${fomo.state}, ${fomoSpent().all} of ${CONFIG.pumpfomoDaily} credits today, ${fomoSpent().own} on our own token, ${fomoSpent().more} on follow-ups` : CONFIG.pumpKey ? pump.state : "no key", gmgn: CONFIG.gmgnKey ? gmgn.state : "no key" });

// here and not in startOutside: a visitor may ask before that runs, and would cost credits
if (SOURCES.includes("pump")) takeOver();

export function startOutside() {
  const loop = (what: () => Promise<void>, every: number, source: Source) => {
    const step = async () => {
      if (!source.resting) await what().catch(() => {});
      setTimeout(step, every).unref();
    };
    // after the first copy of the indexer: only calls on tokens we know are kept
    setTimeout(step, 5000).unref();
  };
  if (CONFIG.pumpfomoKey) loop(fomoFeed, FOMO_STEP_MS, fomo);
  else if (CONFIG.pumpKey) loop(pumpFeed, PUMP_FEED_MS, pump);
  if (CONFIG.gmgnKey) loop(gmgnFeed, GMGN_FEED_MS, gmgn);
  if (SOURCES.length)
    setInterval(() => {
      forget();
      run("DELETE FROM gmgn_calls WHERE ts < ?", now() - GMGN_KEEP_S);
    }, 10 * 60_000).unref();
}
