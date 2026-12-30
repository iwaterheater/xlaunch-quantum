// Every /api endpoint the site calls. Shapes: src/lib/types.ts.
import { randomBytes } from "node:crypto";
import { readdirSync, statSync, writeFileSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { CHAIN_ID, CONTRACTS, LOCKERS, SUPPLY, V3_FEE_BPS, type Hex } from "../../src/config/contracts.ts";
import { QUOTES } from "../../src/config/quotes.ts";
import { distributorAbi } from "../../src/lib/chain/abis.ts";
import { createSession, endSession, mustViewer, newNonce, verifyAction, viewer } from "./auth.ts";
import "./calls.ts";
import { client, nodesSilent, norm, refused, silentSince } from "./chain.ts";
import { CONFIG } from "./config.ts";
import { all, get, run } from "./db.ts";
import { Buckets, clientIp, isLocal, LIMITS, rateKey } from "./guard.ts";
import { addr, HttpError, int, isAddr, readBody, Reply, route, tooMany, type Req } from "./http.ts";
import { outsideState, SOURCES } from "./outside.ts";
import { demandKey, hadKeyAt } from "./quantum.ts";
import { coinUsd, quoteDepth, quoteInOkb, quoteUsd } from "./price.ts";
import { settings } from "./settings.ts";
import { head, headAt, lastSync, ready } from "./sync.ts";
import {
  aggByToken,
  aggByTrader,
  BANNER_PRESET,
  contractLabel,
  creatorFeeBps,
  now,
  pendingFees,
  position,
  profileOf,
  profiles,
  quoteFields,
  sparks,
  SYSTEM,
  tokenByAddress,
  tokenOut,
  tokenStats,
  UPLOAD_PATH,
  withQuote,
  type TokenRow,
  type TradeRow,
} from "./views.ts";

const visible = "hidden = 0";
const tokenOr404 = (a: string) => {
  const t = tokenByAddress(addr(a));
  if (!t) throw new HttpError(404, "token not found", "not-found");
  return t;
};
const withProfiles = <T extends { trader: string }>(rows: T[]) => {
  const p = profiles(rows.map((r) => r.trader));
  return rows.map((r) => ({ ...r, profile: p.get(r.trader) ?? null, hidden: false }));
};

// ---------- site ----------
/**
 * For uptime checks: 200 while the copy of the indexer keeps up with the chain, else 503. The details only go to
 * requests made on the server itself; the public gets {ok} with the same status.
 */
route("GET", "/api/health", (r) => {
  const problems: string[] = [];
  const syncAge = lastSync ? Math.round((Date.now() - lastSync) / 1000) : null;
  const behind = headAt ? now() - headAt : null;
  if (!ready) problems.push("the first copy of the indexer is not in yet");
  if (syncAge === null || syncAge > 120) problems.push("the indexer does not answer");
  if (behind !== null && behind > 300) problems.push(`the indexer is ${behind} s behind the chain`);
  if (silentSince && Date.now() - silentSince > 120_000) problems.push("X Layer's nodes do not answer: pools and launch terms are not read");
  if (!coinUsd()) problems.push("no OKB price");
  if (settings.keyListed === false) problems.push("launches are off: our signing key is not on the list in X Layer");
  const body = { ok: !problems.length, problems, headBlock: head, behindSec: behind, syncAgeSec: syncAge, calls: outsideState() };
  const out = isLocal(r.raw) ? body : { ok: body.ok };
  return problems.length ? new Reply(503, out) : out;
});

/** The figures of /api/stats that need whole-table scans, kept for a few seconds. */
let totals: { at: number; v: ReturnType<typeof countTotals> } | null = null;
function countTotals() {
  const t = now();
  const s = get<{ n: number; g: number; d: number; q: number }>(`SELECT COUNT(*) n, SUM(graduated) g, SUM(kind = 'tax') d, SUM(quantum >= 1) q FROM tokens WHERE ${visible}`)!;
  const day = get<{ v: number; n: number }>("SELECT COALESCE(SUM(eth), 0) v, COUNT(*) n FROM trades WHERE ts >= ?", t - 86400)!;
  const ever = get<{ v: number; n: number }>("SELECT COALESCE(SUM(eth), 0) v, COUNT(*) n FROM trades")!;
  const fresh = get<{ n: number }>(`SELECT COUNT(*) n FROM tokens WHERE ${visible} AND created_at >= ?`, t - 86400)!;
  const system = [...SYSTEM];
  const holders = get<{ n: number }>(
    `SELECT COUNT(DISTINCT b.holder) n FROM balances b JOIN tokens k ON k.address = b.token
      WHERE b.holder NOT IN (k.pool, k.curve, k.address, k.distributor) AND b.holder NOT IN (${system.map(() => "?").join(",")})`,
    ...system,
  )!;
  const fees = get<{ creator: number; total: number }>("SELECT COALESCE(SUM(creator_quote), 0) creator, COALESCE(SUM(creator_quote + protocol_quote), 0) total FROM fee_events")!;
  const dividends = get<{ v: number }>("SELECT COALESCE(SUM(rewards_paid), 0) v FROM tokens")!;
  return {
    tokens: s.n,
    tokens24h: fresh.n,
    graduated: s.g ?? 0,
    dividendCoins: s.d ?? 0,
    quantumSigned: s.q ?? 0,
    volume24h: day.v,
    trades24h: day.n,
    volume: ever.v,
    trades: ever.n,
    holders: holders.n,
    creatorPaid: fees.creator,
    feesTotal: fees.total,
    dividendsPaid: dividends.v,
  };
}
route("GET", "/api/stats", () => {
  if (!totals || Date.now() - totals.at > 3000) totals = { at: Date.now(), v: countTotals() };
  return {
    ...totals.v,
    // Every amount above is in OKB; each pair's dollar price is for amounts shown in it (0 while unknown).
    okbUsd: coinUsd(),
    pairs: QUOTES.map((q) => ({ address: q.address, symbol: q.symbol, usd: quoteUsd(q.address), depth: quoteDepth(q.address), open: settings.v3Open.get(q.address) ?? true, dividends: settings.taxOpen.has(q.address) })),
    launchFee: settings.launchFee,
    taxLaunchFee: settings.taxLaunchFee,
    creatorShareBps: settings.creatorShareBps,
    protocolFeeBps: settings.protocolFeeBps,
    chainId: CHAIN_ID,
    headBlock: head,
    headAt,
    /** Sites whose calls on our tokens we show (outside.ts). */
    callSources: SOURCES,
    contracts: { factory: CONTRACTS.factory, locker: CONTRACTS.locker, taxFactory: CONTRACTS.taxFactory, router: CONTRACTS.router, lockers: LOCKERS },
  };
});

/** Trades with their coin's name and pair: eth/price in OKB, eth_native/price_native in the pair token. */
const tradeCols = "t.*, k.name, k.symbol, k.image, k.quote, k.kind";
type TradeOut = TradeRow & { name: string; symbol: string; image: string; quote: string; kind: string };
route("GET", "/api/trades/recent", (r) => {
  const limit = int(r.query.get("limit"), 20, 1, 100);
  const rows = all<TradeOut>(
    `SELECT ${tradeCols} FROM trades t JOIN tokens k ON k.address = t.token WHERE k.hidden = 0 ORDER BY t.id DESC LIMIT ?`,
    limit,
  );
  return withProfiles(withQuote(rows));
});

// ---------- token lists ----------
let listCache: { at: number; rows: ReturnType<typeof tokenOut>[]; raw: Map<string, TokenRow> } | null = null;
export const invalidateLists = () => {
  listCache = null;
};
function listAll() {
  if (listCache && Date.now() - listCache.at < 3000) return listCache;
  const raw = all<TokenRow>(`SELECT * FROM tokens WHERE ${visible}`);
  const st = tokenStats();
  listCache = { at: Date.now(), rows: raw.map((x) => tokenOut(x, st.get(x.address))), raw: new Map(raw.map((x) => [x.address, x])) };
  return listCache;
}

function filtered(r: Req) {
  const filter = r.query.get("filter") ?? "all";
  const q = (r.query.get("q") ?? "").trim().toLowerCase();
  /** Only coins on this pair (its token's address): the board's pair chips. */
  const pair = r.query.get("quote");
  let rows = listAll().rows;
  if (pair && isAddr(pair)) {
    const want = norm(pair);
    rows = rows.filter((x) => norm(x.quote) === want);
  }
  if (filter === "graduated") rows = rows.filter((x) => x.graduated);
  else if (filter === "climbing") rows = rows.filter((x) => !x.graduated);
  else if (filter === "dividend") rows = rows.filter((x) => x.kind === "tax");
  else if (filter === "quantum") rows = rows.filter((x) => x.quantum > 0);
  else if (filter === "stocks") rows = rows.filter((x) => x.quote_symbol !== "OKB" && x.quote_symbol !== "USDC");
  if (q) {
    // A leading $ is how people write tickers.
    const s = q.replace(/^\$/, "");
    const hex = /^(0x)?[0-9a-f]{4,40}$/.test(q) ? q.replace(/^0x/, "") : "";
    rows = rows.filter((x) => x.name.toLowerCase().includes(s) || x.symbol.toLowerCase().includes(s) || (hex && (x.address.includes(hex) || x.creator === `0x${hex}`)));
  }
  return rows;
}

route("GET", "/api/tokens", (r) => {
  const sort = r.query.get("sort") ?? "trending";
  const limit = int(r.query.get("limit"), 50, 1, 200);
  const offset = int(r.query.get("offset"), 0, 0, 1e6);
  const rows = [...filtered(r)];
  const by: Record<string, (a: (typeof rows)[0], b: (typeof rows)[0]) => number> = {
    trending: (a, b) => b.volume1h * 4 + b.volume24h - (a.volume1h * 4 + a.volume24h) || b.last_trade_at - a.last_trade_at || b.created_at - a.created_at,
    new: (a, b) => b.created_at - a.created_at,
    old: (a, b) => a.created_at - b.created_at,
    movers: (a, b) => (b.trades24h > 0 ? b.change24h : -Infinity) - (a.trades24h > 0 ? a.change24h : -Infinity) || b.volume24h - a.volume24h,
    mcap: (a, b) => b.mcap - a.mcap,
    volume: (a, b) => b.volume24h - a.volume24h || b.volume - a.volume,
    graduating: (a, b) => Number(a.graduated) - Number(b.graduated) || b.progress - a.progress,
    active: (a, b) => b.last_trade_at - a.last_trade_at || b.created_at - a.created_at,
  };
  rows.sort(by[sort] ?? by.trending);
  const page = rows.slice(offset, offset + limit);
  if (r.query.get("spark") !== "1") return page;
  const raw = listAll().raw;
  const sp = sparks(page.map((x) => raw.get(x.address)!).filter(Boolean));
  return page.map((x) => ({ ...x, spark: sp.get(x.address) ?? [] }));
});

route("GET", "/api/tokens/count", (r) => ({ total: filtered(r).length }));

// ---------- one token ----------
route("GET", "/api/tokens/:a", (r) => {
  const t = tokenOr404(r.params.a);
  const same = all<{ address: string; created_at: number }>("SELECT address, created_at FROM tokens WHERE lower(name) = lower(?) AND hidden = 0 ORDER BY created_at, address", t.name);
  return {
    ...tokenOut(t),
    creator_profile: profileOf(t.creator),
    // the creator's wallet had named a quantum key by then: its signature is expected on the launch
    key_expected: hadKeyAt(t.creator, t.created_at),
    og: same[0]?.address === t.address,
    same_name: same.length - 1,
    ...(r.query.get("spark") === "1" ? { spark: sparks([t]).get(t.address) ?? [] } : {}),
  };
});

route("GET", "/api/tokens/:a/trades", (r) => {
  const t = tokenOr404(r.params.a);
  const limit = int(r.query.get("limit"), 100, 1, 500);
  const before = int(r.query.get("before"), 0, 0, Number.MAX_SAFE_INTEGER);
  const trader = r.query.get("trader");
  const conds = ["token = ?"];
  const params: (string | number)[] = [t.address];
  if (trader) {
    conds.push("trader = ?");
    params.push(addr(trader));
  }
  if (before) {
    conds.push("id < ?");
    params.push(before);
  }
  const rows = all<TradeRow>(`SELECT * FROM trades WHERE ${conds.join(" AND ")} ORDER BY id DESC LIMIT ?`, ...params, limit);
  const q = quoteFields(t.quote);
  return withProfiles(rows.map((x) => ({ ...x, ...q })));
});

const CANDLE_PAGE = 2000;
/** Price candles in OKB, or with ?unit=native in the coin's pair token (prices and volume). */
route("GET", "/api/tokens/:a/candles", (r) => {
  const t = tokenOr404(r.params.a);
  const iv = int(r.query.get("interval"), 900, 1, 7 * 86400);
  const before = int(r.query.get("before"), 0, 0, Number.MAX_SAFE_INTEGER);
  const nat = r.query.get("unit") === "native";
  const rows = all<{ price: number; eth: number; ts: number }>(
    `SELECT ${nat ? "price_native price, eth_native eth" : "price, eth"}, ts FROM trades WHERE token = ? ${before ? "AND ts < ?" : ""} ORDER BY id`,
    ...(before ? [t.address, before] : [t.address]),
  );
  const out: { time: number; open: number; high: number; low: number; close: number; volume: number }[] = [];
  let prev = nat ? t.initial_price_native : t.initial_price;
  for (const x of rows) {
    const time = Math.floor(x.ts / iv) * iv;
    let c = out[out.length - 1];
    if (!c || c.time !== time) {
      c = { time, open: prev, high: prev, low: prev, close: prev, volume: 0 };
      out.push(c);
    }
    c.high = Math.max(c.high, x.price);
    c.low = Math.min(c.low, x.price);
    c.close = x.price;
    c.volume += x.eth;
    prev = x.price;
  }
  return out.slice(-CANDLE_PAGE);
}, LIMITS.heavy);

route("GET", "/api/tokens/:a/holder-stats", (r) => {
  const t = tokenOr404(r.params.a);
  const filter = r.query.get("filter") ?? "all";
  const balances = all<{ holder: string; balance: number }>("SELECT holder, balance FROM balances WHERE token = ? ORDER BY balance DESC", t.address);
  const aggs = new Map(aggByToken(t.address).map((x) => [x.trader, x]));
  const p = profiles(balances.slice(0, 200).map((b) => b.holder));
  const total = SUPPLY;
  let rows = balances.map((b) => {
    const a = aggs.get(b.holder);
    const label = contractLabel(b.holder, t);
    const ps = position(a, b.balance, t.price);
    return {
      address: b.holder,
      balance: b.balance,
      spent: ps.spent,
      received: ps.received,
      value: ps.value,
      unrealized: label ? 0 : ps.unrealized,
      pnl: label ? 0 : ps.pnl,
      pnlPct: label ? 0 : ps.pnlPct,
      share: total > 0 ? (b.balance / total) * 100 : 0,
      /** Coins that came or went without a trade here: sent by another wallet, or traded elsewhere. */
      moved: label ? 0 : b.balance - ((a?.bought ?? 0) - (a?.sold ?? 0)),
      label: label ?? (b.holder === t.creator ? "dev" : null),
      contract: !!label,
      buys: a?.buys ?? 0,
      sells: a?.sells ?? 0,
      bought: a?.bought ?? 0,
      sold: a?.sold ?? 0,
      profile: p.get(b.holder) ?? null,
    };
  });
  const people = rows.filter((x) => !x.contract);
  const counts = {
    all: people.length,
    dev: rows.some((x) => x.address === t.creator) ? 1 : 0,
    profit: people.filter((x) => x.pnl > 0).length,
    loss: people.filter((x) => x.pnl < 0).length,
  };
  const top10 = people.slice(0, 10).reduce((s, x) => s + x.share, 0);
  if (filter === "dev") rows = rows.filter((x) => x.address === t.creator);
  else if (filter === "profit") rows = people.filter((x) => x.pnl > 0);
  else if (filter === "loss") rows = people.filter((x) => x.pnl < 0);
  else if (filter === "following") {
    const me = mustViewer(r);
    const f = new Set(all<{ followee: string }>("SELECT followee FROM follows WHERE follower = ?", me).map((x) => x.followee));
    rows = rows.filter((x) => f.has(x.address));
  }
  const at = get<{ id: number }>("SELECT MAX(id) id FROM trades WHERE token = ?", t.address)?.id ?? 0;
  return { counts, top10, rows: rows.slice(0, 200), at };
}, LIMITS.heavy);

/** Coins each fee claim burned (V3 coins), oldest first: the marks on the chart. */
route("GET", "/api/tokens/:a/burns", (r) => {
  const t = tokenOr404(r.params.a);
  return all<{ tx_hash: string; ts: number; amount: number }>("SELECT tx_hash, ts, burned amount FROM fee_events WHERE token = ? AND burned > 0 ORDER BY id DESC LIMIT 200", t.address).reverse();
});

/** A dividend coin's payouts as its distributor counts them, in the pair token; read from the chain, kept 15 s. */
const payoutCache = new Map<string, { at: number; deposited: number; claimed: number; holders: number; floor: number }>();
route("GET", "/api/tokens/:a/dividends", async (r) => {
  const t = tokenOr404(r.params.a);
  const q = quoteFields(t.quote);
  if (t.kind !== "tax" || !t.distributor) return { ...q, deposited_native: 0, claimed_native: 0, deposited: 0, claimed: 0, holders: 0, floor: 0 };
  let v = payoutCache.get(t.address);
  if (!v || Date.now() - v.at > 15_000) {
    const c = <N extends "totalDeposited" | "totalClaimed" | "shareholderCount" | "MIN_SHARE_BALANCE">(functionName: N) =>
      client.readContract({ address: t.distributor as Hex, abi: distributorAbi, functionName });
    const [deposited, claimed, holders, floor] = await Promise.all([c("totalDeposited"), c("totalClaimed"), c("shareholderCount"), c("MIN_SHARE_BALANCE")]);
    const u = 10 ** q.quote_decimals;
    v = { at: Date.now(), deposited: Number(deposited) / u, claimed: Number(claimed) / u, holders: Number(holders), floor: Number(floor) / 1e18 };
    payoutCache.set(t.address, v);
  }
  const rate = quoteInOkb(t.quote);
  return { ...q, deposited_native: v.deposited, claimed_native: v.claimed, deposited: v.deposited * rate, claimed: v.claimed * rate, holders: v.holders, floor: v.floor };
});

/**
 * Creator fees of one coin. A V3 coin's gather in its pool until somebody collects them: `claimed` is what was paid
 * out so far, `unclaimed` the creator's part of what waits. A dividend coin pays its creator inside every trade, so
 * nothing waits, and what went to the creator follows from what went to the holders: the two share in a fixed ratio.
 * Amounts in OKB; the *_native ones in the pair token. When the pool can't be read, that is an error; `without`: then
 * only what was paid out counts.
 */
async function feeSummary(t: TokenRow, without = false) {
  const q = quoteFields(t.quote);
  if (t.kind === "tax") {
    const native = t.dividend_bps > 0 ? (t.rewards_paid_native * t.creator_bps) / t.dividend_bps : 0;
    const okb = native * quoteInOkb(t.quote);
    return { ...q, auto: true, earned: okb, claimed: okb, unclaimed: 0, earned_native: native, claimed_native: native, unclaimed_native: 0, pending_burn: 0, count: 0, claims: [] as FeeClaim[] };
  }
  const claims = all<FeeClaim>(
    `SELECT tx_hash, ts, block, recipient "to", creator_quote amount, creator_quote + protocol_quote total, creator_native amount_native, creator_native + protocol_native total_native, burned
       FROM fee_events WHERE token = ? ORDER BY id DESC LIMIT 200`,
    t.address,
  );
  const count = get<{ n: number }>("SELECT COUNT(*) n FROM fee_events WHERE token = ?", t.address)!.n;
  const share = t.creator_share_bps / 10_000;
  const none = { native: 0, okb: 0, burn: 0 };
  const pool = !without ? await pendingFees(t) : nodesSilent() ? none : await pendingFees(t).catch(() => none);
  const pending = pool.okb * share;
  const pendingNative = pool.native * share;
  return {
    ...q,
    auto: false,
    earned: t.creator_fees + pending,
    claimed: t.creator_fees,
    unclaimed: pending,
    earned_native: t.creator_fees_native + pendingNative,
    claimed_native: t.creator_fees_native,
    unclaimed_native: pendingNative,
    pending_burn: pool.burn,
    count,
    claims,
  };
}
interface FeeClaim {
  tx_hash: string;
  ts: number;
  block: number;
  to: string;
  amount: number;
  total: number;
  amount_native: number;
  total_native: number;
  burned: number | null;
}
route("GET", "/api/tokens/:a/fee-claims", (r) => feeSummary(tokenOr404(r.params.a)));

route("POST", "/api/trade-failure", async (r) => {
  const b = await r.json().catch(() => ({}));
  console.warn("trade failure:", JSON.stringify(b).slice(0, 500));
  return { ok: true };
}, LIMITS.write);

// ---------- users ----------
function userPositions(a: string) {
  const aggs = aggByTrader(a);
  const bal = new Map(all<{ token: string; balance: number }>("SELECT token, balance FROM balances WHERE holder = ?", a).map((x) => [x.token, x.balance]));
  const addrs = [...new Set([...aggs.map((x) => x.token), ...bal.keys()])];
  const toks = new Map(addrs.map((x) => [x, tokenByAddress(x)]).filter((x): x is [string, TokenRow] => !!x[1]));
  const st = tokenStats();
  const aggMap = new Map(aggs.map((x) => [x.token, x]));
  return addrs
    .filter((x) => toks.has(x))
    .map((x) => {
      const t = toks.get(x)!;
      const g = aggMap.get(x);
      const balance = bal.get(x) ?? 0;
      const ps = position(g, balance, t.price);
      const p24 = st.get(x)?.price24h ?? t.initial_price;
      return {
        address: x,
        name: t.name,
        symbol: t.symbol,
        image: t.image,
        hidden: !!t.hidden,
        kind: t.kind,
        graduated: !!t.graduated,
        ...quoteFields(t.quote),
        balance,
        value: ps.value,
        value24h: balance * p24,
        price: t.price,
        mcap: t.price * SUPPLY,
        avgEntryMcap: ps.avg * SUPPLY,
        bought: g?.bought ?? 0,
        sold: g?.sold ?? 0,
        spent: ps.spent,
        received: ps.received,
        realized: ps.realized,
        unrealized: ps.unrealized,
        pnl: ps.pnl,
        pnlPct: ps.pnlPct,
        costRemaining: ps.costRemaining,
        firstBuy: g?.firstBuy ?? 0,
        lastTrade: g?.lastTrade ?? 0,
        trades: g?.n ?? 0,
        open: balance > 0,
      };
    });
}

/** `job` over `items`, `size` at a time: each of these is a request of its own, and the nodes count them by the second. */
async function inTurns<T, R>(items: T[], size: number, job: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(job))));
  return out;
}

/** Coins whose creator fees go to this wallet, or that it launched, and what they earned. */
async function creatorFees(a: string) {
  const toks = all<TokenRow>("SELECT * FROM tokens WHERE creator = ? OR recipient = ? ORDER BY created_at DESC LIMIT 60", a, a);
  const tokens = await inTurns(toks, 8, async (t) => {
    const f = await feeSummary(t, true);
    return {
      address: t.address,
      name: t.name,
      symbol: t.symbol,
      image: t.image,
      kind: t.kind,
      creator: t.creator,
      creator_fee_bps: creatorFeeBps(t),
      pool_fee_bps: t.kind === "v3" ? V3_FEE_BPS : 0,
      creator_fee_recipient: t.recipient,
      /** Whether the fees are this wallet's (it launched the coin, but somebody else may have taken it over). */
      mine: t.recipient === a || (t.creator === a && !!t.vault && t.recipient === t.vault),
      /** They go to the quantum vault of whoever launched it. */
      vault: !!t.vault && t.recipient === t.vault,
      position_id: t.position_id,
      locker: t.locker,
      hidden: !!t.hidden,
      auto: f.auto,
      earned: f.earned,
      claimed: f.claimed,
      unclaimed: f.unclaimed,
      earned_native: f.earned_native,
      claimed_native: f.claimed_native,
      unclaimed_native: f.unclaimed_native,
      ...quoteFields(t.quote),
      claim_count: f.count,
      last_claim: f.claims[0]?.ts ?? null,
    };
  });
  const claims = all<{ tx_hash: string; ts: number; amount: number; amount_native: number; quote: string; pairs: number; to: string; tokens: number }>(
    `SELECT tx_hash, MAX(ts) ts, SUM(creator_quote) amount, SUM(creator_native) amount_native, MIN(quote) quote, COUNT(DISTINCT quote) pairs,
       recipient "to", COUNT(*) tokens FROM fee_events WHERE recipient = ? GROUP BY tx_hash ORDER BY ts DESC LIMIT 100`,
    a,
  ).map(({ pairs, quote, amount_native, ...c }) => {
    // One collection can cover coins on several pairs: its native amount (and pair) only when they share one.
    const q = pairs === 1 ? quoteFields(quote) : null;
    return { ...c, amount_native: q ? amount_native : null, quote: q?.quote ?? null, quote_symbol: q?.quote_symbol ?? null, quote_decimals: q?.quote_decimals ?? null };
  });
  return { tokens, claims, claimCount: claims.length, claimed: claims.reduce((s, c) => s + c.amount, 0) };
}

route("GET", "/api/users/:a", async (r) => {
  const a = addr(r.params.a);
  const created = all<TokenRow>("SELECT * FROM tokens WHERE creator = ? AND hidden = 0 ORDER BY created_at DESC LIMIT 200", a).map((t) => tokenOut(t));
  const positions = userPositions(a);
  const holdings = positions
    .filter((p) => p.balance > 0)
    .map((p) => ({ address: p.address, name: p.name, symbol: p.symbol, image: p.image, price: p.price, graduated: p.graduated ? 1 : 0, balance: p.balance, hidden: p.hidden, value: p.value }))
    .sort((x, y) => y.value - x.value);
  const trades = withQuote(
    all<TradeOut>(`SELECT ${tradeCols} FROM trades t JOIN tokens k ON k.address = t.token WHERE t.trader = ? ORDER BY t.id DESC LIMIT 100`, a),
  );
  const traded = positions.filter((p) => p.trades > 0);
  const first = get<{ ts: number }>("SELECT MIN(ts) ts FROM trades WHERE trader = ?", a)?.ts ?? null;
  const stats = {
    portfolioValue: holdings.reduce((s, x) => s + x.value, 0),
    change24h: positions.reduce((s, x) => s + (x.value - x.value24h), 0),
    realized: positions.reduce((s, x) => s + x.realized, 0),
    unrealized: positions.reduce((s, x) => s + x.unrealized, 0),
    bought: positions.reduce((s, x) => s + x.spent, 0),
    sold: positions.reduce((s, x) => s + x.received, 0),
    trades: traded.reduce((s, x) => s + x.trades, 0),
    tokensTraded: traded.length,
    winRate: traded.length ? (traded.filter((x) => x.pnl > 0).length / traded.length) * 100 : null,
    firstSeen: first,
  };
  const best = [...traded].filter((x) => x.pnl > 0).sort((x, y) => y.pnl - x.pnl).slice(0, 3);
  return {
    address: a,
    created,
    holdings,
    trades: trades.map((x) => ({ ...x, profile: null, hidden: false })),
    positions: positions.sort((x, y) => y.lastTrade - x.lastTrade),
    stats,
    best,
    creatorFees: await creatorFees(a),
  };
});

const WINDOWS: Record<string, number> = { "24h": 86400, "7d": 7 * 86400, "30d": 30 * 86400 };
/** The `window` the site sends: 24h, 7d, 30d or all (24h when missing); anything else is a 400. */
const windowOf = (r: Req, def = "24h") => {
  const w = r.query.get("window") ?? def;
  if (w !== "all" && !Object.hasOwn(WINDOWS, w)) throw new HttpError(400, "window must be 24h, 7d, 30d or all", "window");
  return w;
};
route("GET", "/api/users/:a/pnl", (r) => {
  const a = addr(r.params.a);
  const w = windowOf(r, "all");
  const trades = all<TradeRow>("SELECT * FROM trades WHERE trader = ? ORDER BY id", a);
  if (!trades.length) return { points: [] };
  const t1 = now();
  const span = w === "all" ? 0 : WINDOWS[w];
  const t0 = span ? t1 - span : trades[0].ts;
  const tokens = [...new Set(trades.map((x) => x.token))];
  const hist = new Map<string, { ts: number; price: number }[]>();
  for (const tk of tokens) hist.set(tk, all<{ ts: number; price: number }>("SELECT ts, price FROM trades WHERE token = ? ORDER BY id", tk));
  const priceAt = (tk: string, ts: number) => {
    const h = hist.get(tk)!;
    let lo = 0;
    let hi = h.length - 1;
    let p = h[0]?.price ?? 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (h[mid].ts <= ts) {
        p = h[mid].price;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return p;
  };
  const N = 80;
  const held = new Map<string, number>();
  let cash = 0;
  let i = 0;
  const points: [number, number, number][] = [];
  for (let k = 0; k <= N; k++) {
    const ts = Math.round(t0 + ((t1 - t0) * k) / N);
    while (i < trades.length && trades[i].ts <= ts) {
      const x = trades[i++];
      held.set(x.token, Math.max(0, (held.get(x.token) ?? 0) + (x.is_buy ? x.amount : -x.amount)));
      cash += x.is_buy ? -x.eth : x.eth;
    }
    let value = 0;
    for (const [tk, n] of held) if (n > 0) value += n * priceAt(tk, ts);
    points.push([ts, cash + value, value]);
  }
  if (span) {
    const base = points[0][1];
    for (const p of points) p[1] -= base;
  }
  return { points };
}, LIMITS.heavy);

/** Dividends of a wallet, coin by coin: what waits to be claimed and what it already got, from the distributors. */
const rewardCache = new Map<string, { at: number; rows: unknown[] }>();
route("GET", "/api/users/:a/rewards", async (r) => {
  const a = addr(r.params.a);
  const hit = rewardCache.get(a);
  if (hit && Date.now() - hit.at < 15_000) return hit.rows;
  // Every dividend coin the wallet holds or has traded: sold coins may still owe it something.
  const toks = all<TokenRow>(
    `SELECT * FROM tokens WHERE kind = 'tax' AND distributor != '' AND (address IN (SELECT token FROM balances WHERE holder = ?) OR address IN (SELECT DISTINCT token FROM trades WHERE trader = ?))`,
    a,
    a,
  );
  const rows = (
    await Promise.all(
      toks.map(async (t) => {
        const at = { address: t.distributor as Hex, abi: distributorAbi } as const;
        try {
          const [claimable, acc] = await Promise.all([
            client.readContract({ ...at, functionName: "claimable", args: [a as Hex] }),
            client.readContract({ ...at, functionName: "accounts", args: [a as Hex] }),
          ]);
          const q = quoteFields(t.quote);
          const u = 10 ** q.quote_decimals;
          const rate = quoteInOkb(t.quote);
          const c = Number(claimable) / u;
          const got = Number(acc[3]) / u;
          if (!c && !got) return null;
          return { token: t.address, name: t.name, symbol: t.symbol, image: t.image, distributor: t.distributor, ...q, claimable_native: c, claimable: c * rate, received_native: got, received: got * rate };
        } catch (e) {
          // no answer is not "nothing": the page then says so and asks again
          if (!refused(e)) throw e;
          return null;
        }
      }),
    )
  )
    .filter((x) => !!x)
    .sort((x, y) => y.claimable - x.claimable || y.received - x.received);
  rewardCache.set(a, { at: Date.now(), rows });
  if (rewardCache.size > 1000) rewardCache.delete(rewardCache.keys().next().value!);
  return rows;
}, LIMITS.heavy);

// ---------- traders ----------
interface TraderOut {
  trader: string;
  volume: number;
  trades: number;
  buys: number;
  sells: number;
  holdings: number;
  pnl: number;
}
const traderCache = new Map<string, { at: number; rows: TraderOut[] }>();
function traders(window: string): TraderOut[] {
  const hit = traderCache.get(window);
  if (hit && Date.now() - hit.at < 15_000) return hit.rows;
  const since = WINDOWS[window] ? now() - WINDOWS[window] : 0;
  const prices = new Map(all<{ address: string; price: number }>("SELECT address, price FROM tokens").map((x) => [x.address, x.price]));
  const holdings = new Map(
    all<{ holder: string; v: number }>("SELECT b.holder, SUM(b.balance * k.price) v FROM balances b JOIN tokens k ON k.address = b.token GROUP BY b.holder").map((x) => [x.holder, x.v]),
  );
  const rows = all<{ trader: string; token: string; volume: number; n: number; buys: number; bought: number; sold: number; spent: number; received: number }>(
    `SELECT trader, token, SUM(eth) volume, COUNT(*) n, SUM(is_buy) buys,
       SUM(CASE WHEN is_buy = 1 THEN amount ELSE 0 END) bought, SUM(CASE WHEN is_buy = 0 THEN amount ELSE 0 END) sold,
       SUM(CASE WHEN is_buy = 1 THEN eth ELSE 0 END) spent, SUM(CASE WHEN is_buy = 0 THEN eth ELSE 0 END) received
     FROM trades WHERE ts >= ? GROUP BY trader, token`,
    since,
  );
  const by = new Map<string, TraderOut>();
  for (const x of rows) {
    if (SYSTEM.has(x.trader)) continue;
    let o = by.get(x.trader);
    if (!o) by.set(x.trader, (o = { trader: x.trader, volume: 0, trades: 0, buys: 0, sells: 0, holdings: holdings.get(x.trader) ?? 0, pnl: 0 }));
    o.volume += x.volume;
    o.trades += x.n;
    o.buys += x.buys;
    o.sells += x.n - x.buys;
    o.pnl += x.received - x.spent + Math.max(0, x.bought - x.sold) * (prices.get(x.token) ?? 0);
  }
  const list = [...by.values()];
  traderCache.set(window, { at: Date.now(), rows: list });
  return list;
}
const sortTraders = (list: TraderOut[], sort: string) => [...list].sort(sort === "volume" ? (a, b) => b.volume - a.volume : (a, b) => b.pnl - a.pnl || b.volume - a.volume);

route("GET", "/api/traders", (r) => {
  const list = sortTraders(traders(windowOf(r)), r.query.get("sort") ?? "pnl");
  const offset = int(r.query.get("offset"), 0, 0, 1e6);
  const limit = int(r.query.get("limit"), 50, 1, 200);
  const page = list.slice(offset, offset + limit);
  const p = profiles(page.map((x) => x.trader));
  return page.map((x) => ({ ...x, profile: p.get(x.trader) ?? null }));
}, LIMITS.heavy);
route("GET", "/api/traders/count", (r) => ({ total: traders(windowOf(r)).length }), LIMITS.heavy);
route("GET", "/api/traders/rank/:a", (r) => {
  const a = addr(r.params.a);
  const list = sortTraders(traders(windowOf(r)), r.query.get("sort") ?? "pnl");
  const i = list.findIndex((x) => x.trader === a);
  return { rank: i < 0 ? null : i + 1, total: list.length, volume: i < 0 ? 0 : list[i].volume, pnl: i < 0 ? 0 : list[i].pnl };
}, LIMITS.heavy);

// ---------- profiles, follows, notes ----------
const emptyProfile = (a: string) => ({ address: a, name: "", avatar: "", banner: "", bio: "" });
route("GET", "/api/profiles/:id", (r) => {
  const id = r.params.id;
  if (isAddr(id)) return profileOf(norm(id)) ?? emptyProfile(norm(id));
  const owner = get<{ address: string }>("SELECT address FROM profiles WHERE lower(name) = lower(?) LIMIT 1", id.replace(/^@/, ""))?.address;
  if (!owner) throw new HttpError(404, "profile not found", "not-found");
  return profileOf(owner) ?? emptyProfile(owner);
});

/** Avatar and banner: an image uploaded here (no outside links: their servers would see every viewer), or for the
 * banner one of the site's color presets ("preset:<n>"). */
const imageField = (v: unknown, presets = false) => {
  const s = typeof v === "string" ? v.trim() : "";
  if (s && !UPLOAD_PATH.test(s) && !(presets && BANNER_PRESET.test(s))) throw new HttpError(400, "upload the image first", "image");
  return s;
};
/** Characters that draw nothing or reorder text: controls, zero-width and bidi marks, Hangul fillers. */
const INVISIBLE = /[\p{Cc}\p{Cf}\u115F\u1160\u3164\uFFA0]/gu;
const EMOJI_BEFORE = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F]$/u;
const EMOJI_AFTER = /^\p{Extended_Pictographic}/u;
/**
 * Text shown to others (profile name, bio): invisible characters removed, spaces collapsed, at most `max`
 * characters. A zero-width joiner stays only inside an emoji (👩‍💻); newlines only where `lines` allows.
 */
function plainText(v: unknown, max: number, lines = false): string {
  if (typeof v !== "string") return "";
  let s = v.replace(/\r\n?/g, "\n").replace(lines ? /\t/g : /[\t\n]/g, " ").replace(INVISIBLE, (ch, i: number, all: string) =>
    (ch === "\n" && lines) || (ch === "\u200D" && EMOJI_BEFORE.test(all.slice(Math.max(0, i - 2), i)) && EMOJI_AFTER.test(all.slice(i + 1, i + 3))) ? ch : "",
  );
  s = lines ? s.replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n") : s.replace(/\s+/g, " ");
  return [...s.trim()].slice(0, max).join("").replace(/\u200D$/, "").trim(); // the cut may split an emoji after its joiner
}
route("POST", "/api/profiles/:a", async (r) => {
  const target = addr(r.params.a);
  const b = await r.json();
  const name = plainText(b.name, 32);
  const avatar = imageField(b.avatar);
  const banner = imageField(b.banner, true);
  const bio = plainText(b.bio, 300, true);
  // The text the wallet signed lists the fields exactly as sent.
  const fields = { Name: String(b.name ?? ""), Avatar: String(b.avatar ?? ""), Banner: String(b.banner ?? ""), Bio: String(b.bio ?? "") };
  const signer = await verifyAction(b, "update-profile", fields);
  if (signer !== target) throw new HttpError(403, "you can only edit your own profile");
  demandKey(target, b, "update-profile", fields);
  if (name && get("SELECT 1 FROM profiles WHERE lower(name) = lower(?) AND address != ?", name, target)) throw new HttpError(409, "this name is taken", "taken");
  run(
    `INSERT INTO profiles (address, name, avatar, banner, bio, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (address) DO UPDATE SET name = excluded.name, avatar = excluded.avatar, banner = excluded.banner, bio = excluded.bio, updated_at = excluded.updated_at`,
    target,
    name,
    avatar,
    banner,
    bio,
    now(),
  );
  return profileOf(target) ?? emptyProfile(target);
}, LIMITS.write);

function social(target: string, me: string | null) {
  return {
    followers: get<{ n: number }>("SELECT COUNT(*) n FROM follows WHERE followee = ?", target)!.n,
    following: get<{ n: number }>("SELECT COUNT(*) n FROM follows WHERE follower = ?", target)!.n,
    followedBy: !!me && !!get("SELECT 1 FROM follows WHERE follower = ? AND followee = ?", me, target),
  };
}
route("GET", "/api/profiles/:a/social", (r) => social(addr(r.params.a), viewer(r)));
/** Most wallets one wallet may follow, and most private notes it may keep. */
const MAX_FOLLOWS = 1000;
const MAX_NOTES = 1000;
route("POST", "/api/follows/:a", (r) => {
  const me = mustViewer(r);
  const t = addr(r.params.a);
  if (t === me) throw new HttpError(400, "you cannot follow yourself");
  if (
    !get("SELECT 1 FROM follows WHERE follower = ? AND followee = ?", me, t) &&
    get<{ n: number }>("SELECT COUNT(*) n FROM follows WHERE follower = ?", me)!.n >= MAX_FOLLOWS
  )
    throw new HttpError(409, `you can follow at most ${MAX_FOLLOWS} wallets`, "limit");
  run("INSERT OR IGNORE INTO follows (follower, followee, at) VALUES (?, ?, ?)", me, t, now());
  return social(t, me);
}, LIMITS.write);
route("DELETE", "/api/follows/:a", (r) => {
  const me = mustViewer(r);
  const t = addr(r.params.a);
  run("DELETE FROM follows WHERE follower = ? AND followee = ?", me, t);
  return social(t, me);
}, LIMITS.write);
route("GET", "/api/me/follows", (r) => {
  const me = mustViewer(r);
  const rows =
    r.query.get("kind") === "followers"
      ? all<{ address: string }>("SELECT follower address FROM follows WHERE followee = ? ORDER BY at DESC LIMIT 1000", me)
      : all<{ address: string }>("SELECT followee address FROM follows WHERE follower = ? ORDER BY at DESC LIMIT 1000", me);
  const p = profiles(rows.map((x) => x.address));
  return rows.map((x) => ({ address: x.address, profile: p.get(x.address) ?? null }));
});
route("GET", "/api/me/notes", (r) => {
  const me = mustViewer(r);
  return Object.fromEntries(all<{ target: string; name: string }>("SELECT target, name FROM notes WHERE owner = ?", me).map((x) => [x.target, x.name]));
});
route("PUT", "/api/me/notes/:a", async (r) => {
  const me = mustViewer(r);
  const t = addr(r.params.a);
  const name = plainText((await r.json()).name, 40);
  if (
    name &&
    !get("SELECT 1 FROM notes WHERE owner = ? AND target = ?", me, t) &&
    get<{ n: number }>("SELECT COUNT(*) n FROM notes WHERE owner = ?", me)!.n >= MAX_NOTES
  )
    throw new HttpError(409, `you can keep at most ${MAX_NOTES} notes`, "limit");
  if (name) run("INSERT INTO notes (owner, target, name) VALUES (?, ?, ?) ON CONFLICT (owner, target) DO UPDATE SET name = excluded.name", me, t, name);
  else run("DELETE FROM notes WHERE owner = ? AND target = ?", me, t);
  return { ok: true };
}, LIMITS.write);
route("DELETE", "/api/me/notes/:a", (r) => {
  run("DELETE FROM notes WHERE owner = ? AND target = ?", mustViewer(r), addr(r.params.a));
  return { ok: true };
}, LIMITS.write);

// ---------- auth ----------
route("POST", "/api/auth/nonce", () => ({ nonce: newNonce() }), LIMITS.write);
route("POST", "/api/auth/session", async (r) => createSession(await r.json()), LIMITS.write);
route("POST", "/api/auth/logout", (r) => {
  endSession(r);
  return { ok: true };
}, LIMITS.write);

// ---------- uploads ----------
const MAX_UPLOAD = 4 * 1024 * 1024;
const kindOf = (b: Buffer): string | null => {
  if (b.length > 8 && b[0] === 0x89 && b.toString("latin1", 1, 4) === "PNG") return "png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.length > 6 && b.toString("latin1", 0, 4) === "GIF8") return "gif";
  if (b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "webp";
  return null;
};

/**
 * The bytes of the form's "file" field, as a view into `body` (no copy), or null. Parsing the multipart body here
 * keeps one copy of an upload in memory, where Request.formData() made four.
 */
function fileField(body: Buffer, contentType: string): Buffer | null {
  const m = /;\s*boundary=(?:"([^"]+)"|([^\s;]+))/i.exec(contentType);
  if (!m) return null;
  const first = Buffer.from(`--${m[1] ?? m[2]}`);
  const next = Buffer.from(`\r\n--${m[1] ?? m[2]}`);
  let pos = body.indexOf(first);
  if (pos < 0) return null;
  pos += first.length;
  // After each delimiter: CRLF, the part's headers, an empty line, its bytes, then CRLF and the next delimiter.
  // "--" instead of CRLF closes the form.
  while (body[pos] === 0x0d && body[pos + 1] === 0x0a) {
    const headEnd = body.indexOf("\r\n\r\n", pos);
    if (headEnd < 0) return null;
    const head = body.toString("latin1", pos + 2, headEnd);
    const end = body.indexOf(next, headEnd + 4);
    if (end < 0) return null;
    if (/^content-disposition:[^\r\n]*;\s*name="file"/im.test(head)) return body.subarray(headEnd + 4, end);
    pos = end + next.length;
  }
  return null;
}

// Uploads are never deleted, so they stop once the folder reaches UPLOAD_QUOTA_MB. Its size is counted once at
// start, kept up to date on every upload, and recounted hourly (in case files were removed by hand).
const QUOTA = CONFIG.uploadQuotaMb * 1024 * 1024;
let uploadBytes = readdirSync(CONFIG.uploadDir).reduce((n, f) => {
  try {
    return n + statSync(`${CONFIG.uploadDir}/${f}`).size;
  } catch {
    return n;
  }
}, 0);
setInterval(async () => {
  let n = 0;
  for (const f of await readdir(CONFIG.uploadDir).catch(() => [] as string[])) n += (await stat(`${CONFIG.uploadDir}/${f}`).catch(() => null))?.size ?? 0;
  uploadBytes = n;
}, 3600_000).unref();

/** 10 a minute per visitor, and 60 a minute for everyone together. */
const uploadsPerIp = new Buckets(10, 60_000);
const uploadsAll = new Buckets(60, 60_000);
route("POST", "/api/upload", async (r) => {
  const wait = uploadsPerIp.hit(rateKey(clientIp(r.raw))) || uploadsAll.hit("all");
  if (wait) throw tooMany(wait, "too many uploads, try again in a minute");
  if (uploadBytes >= QUOTA) {
    console.error(`uploads: the folder holds ${Math.round(uploadBytes / 2 ** 20)} MB, the quota is ${CONFIG.uploadQuotaMb} MB (UPLOAD_QUOTA_MB)`);
    throw new HttpError(507, "image storage is full, try again later", "full");
  }
  const ct = r.headers["content-type"] ?? "";
  if (!ct.startsWith("multipart/form-data")) throw new HttpError(400, "send a file");
  const data = fileField(await readBody(r.raw, MAX_UPLOAD + 64 * 1024), ct);
  if (!data || !data.length) throw new HttpError(400, "send a file");
  if (data.length > MAX_UPLOAD) throw new HttpError(413, "image is larger than 4 MB");
  const ext = kindOf(data);
  if (!ext) throw new HttpError(415, "only PNG, JPG, GIF or WEBP", "type");
  if (uploadBytes + data.length > QUOTA) throw new HttpError(507, "image storage is full, try again later", "full");
  const name = `${randomBytes(16).toString("hex")}.${ext}`;
  writeFileSync(`${CONFIG.uploadDir}/${name}`, data);
  uploadBytes += data.length;
  return { url: `/uploads/${name}` };
});
