// Mirrors the Ponder indexer (indexer/ponder) into SQLite and keeps what the lists need ready.
//
// Every POLL_MS one GraphQL request asks for the coins, trades, balances and fee claims that changed since the last
// answer, with a few minutes of overlap, and the answer is written in one transaction. A crash just repeats the
// overlap: inserts are idempotent. Trades that the indexer took back (a reorg) are dropped the same way.
//
// What the indexer doesn't know is read from the contracts: the fee split and start price of a new coin once (facts),
// and the state of a coin's pool or curve every time it moves (refresh).
import { CONTRACTS, DEAD, LOCKERS, SUPPLY, V3_FEE_BPS, ZERO, type Hex } from "../../src/config/contracts.ts";
import { findQuote, NATIVE_QUOTE, QUOTES, type Quote } from "../../src/config/quotes.ts";
import { coinAbi, curveAbi, erc20Abi, lockerAbi, pairAbi, poolAbi, positionsAbi, taxTokenAbi } from "../../src/lib/chain/abis.ts";
import { client, inShort, nodesSilent } from "./chain.ts";
import { CONFIG } from "./config.ts";
import { all, get, getState, run, setState, tx } from "./db.ts";
import { quoteInOkb, waitForRates } from "./price.ts";

export interface Change {
  trades: { token: string; id: number }[];
  tokens: Set<string>;
}
const listeners: ((c: Change) => void)[] = [];
export const onChange = (l: (c: Change) => void) => listeners.push(l);

/** The indexer's newest block and its time, and when it last answered, ms. */
export let head = Number(getState("head") ?? 0);
export let headAt = Number(getState("head_at") ?? 0);
export let lastSync = 0;
/** True once the first full copy is in. */
export let ready = !!getState("cursor");

// ---------- the indexer ----------

const PAGE = 1000;
/** Seconds of overlap between two requests. */
const OVERLAP = 180;

async function gql<T>(query: string): Promise<T> {
  const r = await fetch(CONFIG.indexer, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!r.ok) throw new Error(`indexer: HTTP ${r.status}`);
  const j = (await r.json()) as { data?: T; errors?: { message: string }[] };
  if (j.errors?.length || !j.data) throw new Error(`indexer: ${j.errors?.[0]?.message ?? "no data"}`);
  return j.data;
}

interface PToken {
  id: string;
  curve: string;
  creator: string;
  feeRecipient: string;
  name: string;
  symbol: string;
  metadataURI: string;
  createdAt: string;
  createdBlock: string;
  createdTx: string;
  realEthReserves: string;
  creatorFeesLifetime: string;
  protocolFeesLifetime: string;
  burnedLifetime: string;
  lastTradeAt: string | null;
  lastPriceWeiPerToken: string | null;
  curveProgressBps: number;
  graduated: boolean;
  graduatedAt: string | null;
  lpTokenId: string | null;
  positionId: string | null;
  launchType: string;
  pool: string | null;
  pairToken: string | null;
}
interface PTrade {
  id: string;
  tokenId: string;
  trader: string;
  isBuy: boolean;
  ethAmount: string;
  tokenAmount: string;
  feeWei: string;
  priceAfterWei: string;
  timestamp: string;
  blockNumber: string;
  txHash: string;
}
interface PHolder {
  id: string;
  tokenId: string;
  address: string;
  balance: string;
}
interface PClaim {
  id: string;
  tokenId: string;
  recipient: string;
  isCreator: boolean;
  amount: string;
  timestamp: string;
  blockNumber: string;
  txHash: string;
}
interface Page<T> {
  items: T[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
}

const TOKEN = `id curve creator feeRecipient name symbol metadataURI createdAt createdBlock createdTx realEthReserves creatorFeesLifetime
  protocolFeesLifetime burnedLifetime lastTradeAt lastPriceWeiPerToken curveProgressBps graduated graduatedAt lpTokenId positionId launchType pool pairToken`;
const TRADE = "id tokenId trader isBuy ethAmount tokenAmount feeWei priceAfterWei timestamp blockNumber txHash";
const HOLDER = "id tokenId address balance";
const CLAIM = "id tokenId recipient isCreator amount timestamp blockNumber txHash";

const list = (name: string, where: string, order: string, fields: string, after?: string | null) =>
  `${name}(${where ? `where: {${where}}, ` : ""}orderBy: "${order}", orderDirection: "asc", limit: ${PAGE}${after ? `, after: ${JSON.stringify(after)}` : ""}) { items { ${fields} } pageInfo { hasNextPage endCursor } }`;

/** Every row of `name` past `first`, page by page. */
async function rest<T>(name: string, where: string, order: string, fields: string, first: Page<T>): Promise<T[]> {
  const out = [...first.items];
  for (let p = first; p.pageInfo.hasNextPage && p.pageInfo.endCursor; ) {
    p = (await gql<Record<string, Page<T>>>(`{ ${list(name, where, order, fields, p.pageInfo.endCursor)} }`))[name];
    out.push(...p.items);
  }
  return out;
}

interface News {
  block: number;
  time: number;
  tokens: PToken[];
  trades: PTrade[];
  holders: PHolder[];
  claims: PClaim[];
}
/** What changed at or after `from` (unix seconds); everything when it is 0. All coins or balances on request. */
async function news(from: number, allTokens: boolean, allHolders: boolean): Promise<News> {
  const since = (field: string) => (from > 0 ? `${field}_gte: "${from}"` : "");
  const w = {
    tokens: from > 0 && !allTokens ? `OR: [{createdAt_gte: "${from}"}, {lastTradeAt_gte: "${from}"}]` : "",
    trades: since("timestamp"),
    holders: allHolders ? "" : since("updatedAt"),
    claims: since("timestamp"),
  };
  const d = await gql<{ _meta: { status: Record<string, { block: { number: number; timestamp: number } }> }; tokens: Page<PToken>; trades: Page<PTrade>; holders: Page<PHolder>; feeClaims: Page<PClaim> }>(
    `{ _meta { status } ${list("tokens", w.tokens, "createdAt", TOKEN)} ${list("trades", w.trades, "timestamp", TRADE)} ${list("holders", w.holders, "updatedAt", HOLDER)} ${list("feeClaims", w.claims, "timestamp", CLAIM)} }`,
  );
  const block = Object.values(d._meta.status)[0]?.block;
  if (!block) throw new Error("indexer: no status");
  return {
    block: Number(block.number),
    time: Number(block.timestamp),
    tokens: await rest("tokens", w.tokens, "createdAt", TOKEN, d.tokens),
    trades: await rest("trades", w.trades, "timestamp", TRADE, d.trades),
    holders: await rest("holders", w.holders, "updatedAt", HOLDER, d.holders),
    claims: await rest("feeClaims", w.claims, "timestamp", CLAIM, d.feeClaims),
  };
}

// ---------- amounts ----------

const WAD = 1e18;
/** A pair as amounts are converted: its decimals, and its OKB rate right now. */
interface Pair extends Quote {
  rate: number;
}
function pairOf(address: string): Pair {
  const q = findQuote(address) ?? NATIVE_QUOTE;
  const rate = quoteInOkb(q.address);
  if (!(rate > 0)) throw new Error(`no OKB rate for ${q.symbol} yet`);
  return { ...q, rate };
}
const native = (x: string | bigint, p: Quote) => Number(x) / 10 ** p.decimals;
const coins = (x: string | bigint) => Number(x) / WAD;
/** A price in the pair's smallest units per whole coin, as whole pair tokens. */
const nativePrice = native;
/** Uniswap's price at `tick` for a coin that is token0 there, in whole pair tokens per coin. */
const priceAtTick = (tick: number, p: Quote) => 1.0001 ** tick * 10 ** (18 - p.decimals);
/** The price a pool's sqrtPriceX96 stands for, in whole pair tokens per coin. */
export function priceOfRoot(rootX96: bigint, coinIsToken0: boolean, p: Quote): number {
  const root = Number(rootX96) / 2 ** 96;
  const raw = root * root;
  return raw > 0 ? (coinIsToken0 ? raw : 1 / raw) * 10 ** (18 - p.decimals) : 0;
}

// ---------- writing ----------

interface Known {
  address: string;
  kind: string;
  quote: string;
  curve: string;
  facts: number;
  graduated_at: number | null;
  initial_price_native: number;
  curve_tokens: number;
  raise_target_native: number;
  buy_tax_bps: number;
  sell_tax_bps: number;
  curve_fee_bps: number;
}
const known = (a: string) =>
  get<Known>(
    "SELECT address, kind, quote, curve, facts, graduated_at, initial_price_native, curve_tokens, raise_target_native, buy_tax_bps, sell_tax_bps, curve_fee_bps FROM tokens WHERE address = ?",
    a,
  );

/** Inserts a coin, or updates what can change about it. */
function putToken(t: PToken, change: Change) {
  const p = pairOf(t.pairToken ?? NATIVE_QUOTE.address);
  const kind = t.launchType === "tax" ? "tax" : "v3";
  // The target of a V3 coin is a round number of pair tokens; a curve's follows from its own numbers (facts).
  const target = kind === "v3" ? p.graduateAt : 0;
  const start = kind === "v3" ? priceAtTick(p.startTick, p) : 0;
  const r = run(
    `INSERT OR IGNORE INTO tokens (address, kind, creator, recipient, name, symbol, quote, curve, created_at, created_block, tx_hash, metadata_uri,
       initial_price, initial_price_native, price, price_native, raise_target, raise_target_native)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    t.id, kind, t.creator, t.feeRecipient, t.name, t.symbol, p.address, kind === "tax" ? t.curve : "", Number(t.createdAt), Number(t.createdBlock), t.createdTx, t.metadataURI,
    start * p.rate, start, start * p.rate, start, target * p.rate, target,
  );
  const raised = Math.max(0, native(t.realEthReserves, p));
  const fees = native(t.creatorFeesLifetime, p);
  const next = {
    recipient: t.feeRecipient,
    pool: t.pool ?? "",
    position_id: t.positionId ?? t.lpTokenId ?? "",
    graduated: t.graduated ? 1 : 0,
    graduated_at: t.graduatedAt ? Number(t.graduatedAt) : null,
    progress: t.graduated ? 100 : Math.min(100, t.curveProgressBps / 100),
    raised_native: raised,
    last_trade_at: Number(t.lastTradeAt ?? 0),
    burned: coins(t.burnedLifetime),
    creator_fees_native: fees,
  };
  const old = get<typeof next>(
    "SELECT recipient, pool, position_id, graduated, graduated_at, progress, raised_native, last_trade_at, burned, creator_fees_native FROM tokens WHERE address = ?",
    t.id,
  );
  const same = old && !r.changes && (Object.keys(next) as (keyof typeof next)[]).every((k) => old[k] === next[k]);
  if (same) return;
  run(
    `UPDATE tokens SET recipient = ?, pool = ?, position_id = ?, graduated = ?, graduated_at = ?, progress = ?, raised_native = ?, raised = ?, last_trade_at = ?,
       burned = ?, creator_fees_native = ?, creator_fees = ?, protocol_fees = ?, dirty = 1 WHERE address = ?`,
    next.recipient, next.pool, next.position_id, next.graduated, next.graduated_at, next.progress, raised, raised * p.rate, next.last_trade_at,
    next.burned, fees, fees * p.rate, native(t.protocolFeesLifetime, p) * p.rate, t.id,
  );
  change.tokens.add(t.id);
}

/** Coins each curve has sold after the trades already stored: a curve's price follows from it (see curvePrice). */
const sold = new Map<string, number>();
const soldOf = (token: string) => {
  let s = sold.get(token);
  if (s === undefined) {
    s = get<{ s: number | null }>("SELECT SUM(CASE WHEN is_buy = 1 THEN amount ELSE -amount END) s FROM trades WHERE token = ? AND source = 'curve'", token)?.s ?? 0;
    sold.set(token, s);
  }
  return s;
};
/**
 * The price a curve stands at once it has sold `s` coins. The indexer only has what each trade paid on average, which
 * jumps between a buy and the sell right after it. On the curve, virtual coins times virtual quote never changes, so
 * the price falls out of the coins sold: start / (1 - s / virtual coins at the start)².
 */
function curvePrice(t: Known, s: number): number {
  const v0 = virtualCoins(t.initial_price_native, t.curve_tokens, t.raise_target_native);
  return v0 > s ? t.initial_price_native / (1 - s / v0) ** 2 : 0;
}
/** The virtual coins a curve started with, from its start price p0, the coins on sale c and what selling them all
 *  raises r: r = q0·c / (v0 - c) and p0 = q0 / v0, so v0 = r·c / (r - p0·c). */
const virtualCoins = (p0: number, c: number, r: number) => (r > p0 * c ? (r * c) / (r - p0 * c) : 0);

const lastPrice = (token: string, start: number) =>
  get<{ p: number }>("SELECT price_native p FROM trades WHERE token = ? ORDER BY id DESC LIMIT 1", token)?.p ?? start;

/**
 * The pool's price after a trade. The indexer keeps it as whole smallest units of the pair per coin, which is fine
 * with 18 decimals and useless with USDC's 6: a coin at $0.000004 reads as "4". Then it is worked out from the trade
 * itself: between two prices a and b of one liquidity range the average paid is √a·√b, so b = average² / a.
 */
function poolPriceAfter(x: PTrade, t: Known, p: Pair): number {
  const units = Number(x.priceAfterWei);
  const listed = nativePrice(x.priceAfterWei, p);
  if (units >= 100_000 || t.kind !== "v3") return listed;
  const keep = 1 - V3_FEE_BPS / 10_000; // the pool takes its fee from what comes in
  const paid = x.isBuy ? native(x.ethAmount, p) * keep : native(x.ethAmount, p);
  const got = x.isBuy ? coins(x.tokenAmount) : coins(x.tokenAmount) * keep;
  const before = lastPrice(t.address, t.initial_price_native);
  const after = got > 0 && before > 0 ? (paid / got) ** 2 / before : 0;
  const unit = nativePrice("1", p);
  return Math.abs(after - listed) <= unit * 1.5 ? after : listed;
}

const logIndexOf = (id: string) => {
  const n = Number(id.slice(id.indexOf("-") + 1));
  return Number.isInteger(n) ? n : -1; // "<tx>-launch": the first buy, made inside the launch
};

function putTrade(x: PTrade, change: Change) {
  const t = known(x.tokenId);
  if (!t) return;
  const logIndex = logIndexOf(x.id);
  if (get("SELECT 1 FROM trades WHERE tx_hash = ? AND log_index = ?", x.txHash, logIndex)) return;
  const p = pairOf(t.quote);
  const ts = Number(x.timestamp);
  const amount = coins(x.tokenAmount);
  const paid = native(x.ethAmount, p);
  const onCurve = t.kind === "tax" && (t.graduated_at === null || ts < t.graduated_at || (ts === t.graduated_at && soldOf(t.address) < t.curve_tokens * 0.999));
  let price: number;
  if (onCurve) {
    const s = soldOf(t.address) + (x.isBuy ? amount : -amount);
    sold.set(t.address, s);
    price = t.facts ? curvePrice(t, s) || nativePrice(x.priceAfterWei, p) : nativePrice(x.priceAfterWei, p);
  } else price = poolPriceAfter(x, t, p);
  const fee = t.kind === "v3" ? (paid * V3_FEE_BPS) / 10_000 : onCurve ? native(x.feeWei, p) : (paid * (x.isBuy ? t.buy_tax_bps : t.sell_tax_bps)) / 10_000;
  const r = run(
    `INSERT OR IGNORE INTO trades (token, trader, is_buy, eth, eth_native, amount, price, price_native, fee, source, tx_hash, log_index, block, ts)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    t.address, x.trader, x.isBuy ? 1 : 0, paid * p.rate, paid, amount, price * p.rate, price, fee * p.rate, onCurve ? "curve" : "pool", x.txHash, logIndex, Number(x.blockNumber), ts,
  );
  if (!r.changes) return;
  run("UPDATE tokens SET price = ?, price_native = ?, dirty = 1 WHERE address = ?", price * p.rate, price, t.address);
  change.trades.push({ token: t.address, id: Number(r.lastInsertRowid) });
  change.tokens.add(t.address);
}

function putHolder(h: PHolder, change: Change) {
  const raw = BigInt(h.balance);
  if (raw <= 0n || h.address === ZERO) {
    if (run("DELETE FROM balances WHERE token = ? AND holder = ?", h.tokenId, h.address).changes) change.tokens.add(h.tokenId);
    return;
  }
  const r = run(
    `INSERT INTO balances (token, holder, raw, balance) VALUES (?, ?, ?, ?)
     ON CONFLICT (token, holder) DO UPDATE SET raw = excluded.raw, balance = excluded.balance WHERE raw != excluded.raw`,
    h.tokenId, h.address, raw.toString(), coins(raw),
  );
  if (r.changes) change.tokens.add(h.tokenId);
}

/** The two legs the indexer keeps of one collection ("<tx>-<log>-0" the creator's, "-1" the protocol's), as one row. */
function putClaims(claims: PClaim[], change: Change) {
  const by = new Map<string, { creator?: PClaim; protocol?: PClaim }>();
  for (const c of claims) {
    const key = c.id.replace(/-[01]$/, "");
    const e = by.get(key) ?? by.set(key, {}).get(key)!;
    if (c.isCreator) e.creator = c;
    else e.protocol = c;
  }
  for (const [key, { creator, protocol }] of by) {
    const c = creator ?? protocol!;
    const t = known(c.tokenId);
    if (!t) continue;
    const p = pairOf(t.quote);
    const mine = creator ? native(creator.amount, p) : 0;
    const theirs = protocol ? native(protocol.amount, p) : 0;
    const r = run(
      `INSERT OR IGNORE INTO fee_events (token, recipient, creator_quote, creator_native, protocol_quote, protocol_native, quote, tx_hash, log_index, block, ts)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      t.address, creator?.recipient ?? ZERO, mine * p.rate, mine, theirs * p.rate, theirs, p.address, c.txHash, logIndexOf(key), Number(c.blockNumber), Number(c.timestamp),
    );
    if (r.changes) change.tokens.add(t.address);
  }
}

/** Trades the indexer no longer has: a reorg dropped them. Only when its answer is whole and not behind ours. */
function dropVanished(n: News, from: number, change: Change) {
  const have = new Set(n.trades.map((x) => `${x.txHash}-${logIndexOf(x.id)}`));
  const gone = all<{ id: number; token: string; tx_hash: string; log_index: number }>("SELECT id, token, tx_hash, log_index FROM trades WHERE ts >= ?", from).filter(
    (r) => !have.has(`${r.tx_hash}-${r.log_index}`),
  );
  if (!gone.length) return;
  if (gone.length > 200) return console.warn(`sync: ${gone.length} trades are missing from the indexer's answer; leaving them alone`);
  for (const g of gone) {
    run("DELETE FROM trades WHERE id = ?", g.id);
    run("UPDATE tokens SET dirty = 1 WHERE address = ?", g.token);
    sold.delete(g.token);
    change.tokens.add(g.token);
  }
  console.warn(`sync: dropped ${gone.length} trades the indexer took back`);
}

/** Balances the indexer has no row for at all: only a reorg leaves those. */
function dropGoneHolders(holders: PHolder[], change: Change) {
  if (!holders.length) return;
  const have = new Set(holders.map((h) => `${h.tokenId}-${h.address}`));
  for (const b of all<{ token: string; holder: string }>("SELECT token, holder FROM balances"))
    if (!have.has(`${b.token}-${b.holder}`)) {
      run("DELETE FROM balances WHERE token = ? AND holder = ?", b.token, b.holder);
      change.tokens.add(b.token);
    }
}

// ---------- the contracts ----------

/** What a launch fixed for good: the start price, who gets which part of the fees, and the curve's size. */
async function readFacts(t: { address: string; kind: string; quote: string; curve: string; position_id: string }): Promise<void> {
  const p = pairOf(t.quote);
  const token = t.address as Hex;
  if (t.kind === "v3") {
    if (!t.position_id) return; // the launch's second event is not indexed yet
    const id = BigInt(t.position_id);
    const [pos, metas] = await Promise.all([
      client.readContract({ address: CONTRACTS.positions, abi: positionsAbi, functionName: "positions", args: [id] }),
      Promise.all(LOCKERS.map((l) => client.readContract({ address: l, abi: lockerAbi, functionName: "positionMeta", args: [id] }).catch(() => null))),
    ]);
    const at = metas.findIndex((m) => m && m[1].toLowerCase() === t.address);
    const isToken0 = pos[2].toLowerCase() === t.address;
    // All coins, no pair tokens: the range starts exactly at the opening price, on the side the coin is on.
    const start = isToken0 ? priceAtTick(pos[5], p) : priceAtTick(-pos[6], p);
    run(
      "UPDATE tokens SET facts = 1, locker = ?, creator_share_bps = ?, initial_price_native = ?, initial_price = ? WHERE address = ?",
      at < 0 ? "" : LOCKERS[at], at < 0 ? 0 : metas[at]![3], start, start * p.rate, t.address,
    );
    return;
  }
  const curve = t.curve as Hex;
  const c = <N extends "virtualToken" | "virtualQuote" | "VIRTUAL_QUOTE_0" | "CURVE_TOKENS">(functionName: N) => client.readContract({ address: curve, abi: curveAbi, functionName });
  const x = <N extends "buyTaxBps" | "sellTaxBps" | "dividendBps" | "creatorBps" | "burnBps">(functionName: N) => client.readContract({ address: token, abi: taxTokenAbi, functionName });
  const [vT, vQ, q0, curveTokens, fee, buy, sell, dividend, creator, burn, distributor] = await Promise.all([
    c("virtualToken"),
    c("virtualQuote"),
    c("VIRTUAL_QUOTE_0"),
    c("CURVE_TOKENS"),
    client.readContract({ address: curve, abi: curveAbi, functionName: "TRADE_FEE_BPS" }),
    x("buyTaxBps"),
    x("sellTaxBps"),
    x("dividendBps"),
    x("creatorBps"),
    x("burnBps"),
    client.readContract({ address: token, abi: taxTokenAbi, functionName: "distributor" }),
  ]);
  // Virtual coins times virtual quote stays the same, so the start and the finish both follow from where it is now.
  const k = Number(vT) * Number(vQ);
  const v0 = k / Number(q0);
  const start = nativePrice(BigInt(Math.round((Number(q0) * WAD) / v0)), p) || (Number(q0) / v0) * 10 ** (18 - p.decimals);
  const target = (k / (v0 - Number(curveTokens)) - Number(q0)) / 10 ** p.decimals;
  run(
    `UPDATE tokens SET facts = 1, curve_fee_bps = ?, buy_tax_bps = ?, sell_tax_bps = ?, dividend_bps = ?, creator_bps = ?, burn_bps = ?, distributor = ?, curve_tokens = ?,
       tokens_left = CASE WHEN tokens_left > 0 THEN tokens_left ELSE ? END, initial_price_native = ?, initial_price = ?, raise_target_native = ?, raise_target = ?,
       price_native = CASE WHEN price_native > 0 THEN price_native ELSE ? END, price = CASE WHEN price > 0 THEN price ELSE ? END WHERE address = ?`,
    fee, buy, sell, dividend, creator, burn, distributor.toLowerCase(), coins(curveTokens), coins(curveTokens),
    start, start * p.rate, target, target * p.rate, start, start * p.rate, t.address,
  );
}

/** Reads what a coin's pool or curve holds now, and its price there. */
async function refreshToken(address: string): Promise<void> {
  const t = get<{ kind: string; quote: string; pool: string; curve: string; graduated: number; distributor: string }>("SELECT kind, quote, pool, curve, graduated, distributor FROM tokens WHERE address = ?", address);
  if (!t) return;
  const p = pairOf(t.quote);
  const token = address as Hex;
  const isToken0 = BigInt(address) < BigInt(t.quote);
  // 2 while it is being read: a trade that comes in meanwhile marks the coin again, and it is read once more
  run("UPDATE tokens SET dirty = 2 WHERE address = ?", address);
  const held = (who: Hex) =>
    Promise.all([
      client.readContract({ address: p.address, abi: erc20Abi, functionName: "balanceOf", args: [who] }),
      client.readContract({ address: token, abi: coinAbi, functionName: "balanceOf", args: [who] }),
    ]);
  let price = 0;
  let dexQuote: number | null = null;
  let dexToken: number | null = null;
  let left: number | null = null;
  let raised: number | null = null;
  let paid: number | null = null;
  if (t.kind === "v3") {
    if (!t.pool) return;
    const pool = t.pool as Hex;
    const [slot, [q, c]] = await Promise.all([client.readContract({ address: pool, abi: poolAbi, functionName: "slot0" }), held(pool)]);
    price = priceOfRoot(slot[0], isToken0, p);
    dexQuote = native(q, p);
    dexToken = coins(c);
  } else {
    if (t.graduated && t.pool) {
      const [r0, r1] = await client.readContract({ address: t.pool as Hex, abi: pairAbi, functionName: "getReserves" });
      const [c, q] = isToken0 ? [r0, r1] : [r1, r0];
      dexQuote = native(q, p);
      dexToken = coins(c);
      price = dexToken > 0 ? dexQuote / dexToken : 0;
      left = 0;
    } else {
      const curve = t.curve as Hex;
      const [vT, vQ, l, r] = await Promise.all(
        (["virtualToken", "virtualQuote", "tokensLeft", "quoteRaised"] as const).map((functionName) => client.readContract({ address: curve, abi: curveAbi, functionName })),
      );
      price = vT > 0n ? native(vQ, p) / coins(vT) : 0;
      left = coins(l);
      raised = native(r, p);
    }
    if (t.distributor) paid = native(await client.readContract({ address: t.distributor as Hex, abi: distributorTotals, functionName: "totalDeposited" }), p);
  }
  run(
    `UPDATE tokens SET price_native = CASE WHEN ? > 0 THEN ? ELSE price_native END, price = CASE WHEN ? > 0 THEN ? ELSE price END, dex_quote_native = ?, dex_eth = ?, dex_token = ?,
       tokens_left = COALESCE(?, tokens_left), raised_native = COALESCE(?, raised_native), raised = COALESCE(?, raised),
       rewards_paid_native = COALESCE(?, rewards_paid_native), rewards_paid = COALESCE(?, rewards_paid), dirty = CASE dirty WHEN 2 THEN 0 ELSE dirty END WHERE address = ?`,
    price, price, price, price * p.rate, dexQuote, dexQuote === null ? null : dexQuote * p.rate, dexToken,
    left, raised, raised === null ? null : raised * p.rate, paid, paid === null ? null : paid * p.rate, address,
  );
}
const distributorTotals = [{ type: "function", name: "totalDeposited", inputs: [], outputs: [{ type: "uint256" }], stateMutability: "view" }] as const;

const saidAt = new Map<string, number>();
/** A line in the log, at most one a minute about the same thing: the loop comes round every few seconds. */
function warn(what: string, how: string) {
  if (Date.now() - (saidAt.get(what) ?? 0) < 60_000) return;
  saidAt.set(what, Date.now());
  console.warn(`sync: ${what} ${how}`);
}

/** Runs `job` over `items`, a few dozen at a time (their reads share multicalls), and reports how many failed. */
async function inBatches<T>(items: T[], size: number, what: string, job: (x: T) => Promise<void>): Promise<void> {
  let failed = 0;
  let why = "";
  for (let i = 0; i < items.length; i += size) {
    const res = await Promise.allSettled(items.slice(i, i + size).map(job));
    for (const r of res)
      if (r.status === "rejected") {
        failed++;
        why = inShort(r.reason);
      }
  }
  if (failed) warn(what, `failed for ${failed} of ${items.length}: ${why}`);
}

const missingFacts = (limit: number) =>
  all<{ address: string; kind: string; quote: string; curve: string; position_id: string }>(
    "SELECT address, kind, quote, curve, position_id FROM tokens WHERE facts = 0 ORDER BY created_at DESC LIMIT ?",
    limit,
  );

/**
 * The first copy has every trade there ever was, and a trade's price stays as it is worked out then: it waits for all
 * the launch facts. Only a coin whose own contract doesn't answer is left out.
 */
async function firstFacts(): Promise<void> {
  for (let before = Infinity, vain = 0; ; ) {
    const due = missingFacts(-1).filter((t) => t.kind === "tax" || t.position_id);
    if (!due.length) return;
    vain = due.length < before ? 0 : vain + 1;
    if (vain > 3 && !nodesSilent()) return;
    if (vain) await new Promise((go) => setTimeout(go, 2_000));
    before = due.length;
    await inBatches(due, 40, "reading launch facts", readFacts);
  }
}

/** How long the trades wait for the contracts to be read, ms. */
const PATIENCE = 5_000;
const reading = new Set<string>();
/**
 * Reads the contracts, `job` over `items`, and waits for that, though not for long: nodes that are slow or silent must
 * not hold the trades up. What comes later is announced when it is there. Nothing is asked again meanwhile, and what
 * is left undone stays marked in the database for a next round.
 */
async function read<T extends { address: string }>(what: string, items: T[], first: boolean, job: (x: T) => Promise<void>): Promise<void> {
  if (!items.length || reading.has(what)) return;
  reading.add(what);
  let late = false;
  const work = inBatches(items, 40, what, job).then(() => {
    reading.delete(what);
    if (late) announce({ trades: [], tokens: new Set(items.map((x) => x.address)) });
  });
  if (first) return work;
  let timer: NodeJS.Timeout | undefined;
  const enough = new Promise<void>((go) => (timer = setTimeout(() => go(void (late = true)), PATIENCE)));
  await Promise.race([work, enough]);
  clearTimeout(timer);
  if (late) warn(what, `takes over ${PATIENCE / 1000} s; the trades go on without it`);
}
const announce = (c: Change) => listeners.forEach((l) => l(c));

// ---------- the loop ----------

let fullAt = 0;
/** All coins again (not only the ones that traded), for what changes without a trade: a takeover, a claimed fee. */
const FULL_EVERY = 5 * 60_000;
let holdersAt = 0;
/** Every balance again, in case a transfer the indexer took back left a wrong one behind. */
const HOLDERS_EVERY = 6 * 3600_000;

/** The round that counts: one that was given up on must not write what it still gets. */
let round = 0;

async function tick(): Promise<void> {
  const mine = ++round;
  const cursor = Number(getState("cursor") ?? 0);
  const from = cursor ? Math.max(1, cursor - OVERLAP) : 0;
  const full = !cursor || Date.now() - fullAt > FULL_EVERY;
  const everyone = !cursor || Date.now() - holdersAt > HOLDERS_EVERY;
  const n = await news(from, full, everyone);
  if (mine !== round) return;
  // An indexer that is reading the chain again from the start knows less than we do: keep what we have.
  if (head && n.block < head - 600) {
    if (Date.now() - behindSaid > 60_000) {
      console.warn(`sync: the indexer is at block ${n.block}, we have ${head}: waiting for it to catch up`);
      behindSaid = Date.now();
    }
    return;
  }
  await waitForRates(n.tokens.map((t) => findQuote(t.pairToken)?.address ?? NATIVE_QUOTE.address));
  if (mine !== round) return;

  const change: Change = { trades: [], tokens: new Set() };
  tx(() => n.tokens.forEach((t) => putToken(t, change)));
  // Start prices and curve sizes come before the trades: their prices are worked out from them.
  if (cursor) await read("reading launch facts", missingFacts(400), false, readFacts);
  else await firstFacts();
  if (mine !== round) return announce(change);

  n.trades.sort((a, b) => Number(a.blockNumber) - Number(b.blockNumber) || logIndexOf(a.id) - logIndexOf(b.id));
  const sane = n.block >= head;
  tx(() => {
    for (const x of n.trades) putTrade(x, change);
    for (const h of n.holders) putHolder(h, change);
    putClaims(n.claims, change);
    if (from && sane) dropVanished(n, from, change);
    if (from && sane && everyone) dropGoneHolders(n.holders, change);
    if (sane) {
      head = n.block;
      headAt = n.time;
      setState("head", head);
      setState("head_at", headAt);
      setState("cursor", n.time);
    }
  });
  if (full) fullAt = Date.now();
  if (everyone) holdersAt = Date.now();
  lastSync = Date.now();

  // Fresh pool state for every coin that moved (all of them after a first copy).
  await read("reading pools", all<{ address: string }>("SELECT address FROM tokens WHERE dirty > 0 LIMIT 1000"), !cursor, (t) => refreshToken(t.address));

  ready = true;
  if (change.trades.length || change.tokens.size) announce(change);
}
let behindSaid = 0;

const valuedAt = new Map<string, number>();
/** Values the current state of every coin on a stock or USDC in OKB at its pair's rate now, so lists follow the pair's
 *  price between trades. History keeps the rate it was stored at. True when something changed. */
export function repriceTokens(): boolean {
  let changed = false;
  for (const q of QUOTES) {
    if (q.kind === "native") continue;
    const rate = quoteInOkb(q.address);
    if (!(rate > 0) || valuedAt.get(q.address) === rate) continue;
    const r = run(
      `UPDATE tokens SET price = price_native * ?, initial_price = initial_price_native * ?, raised = raised_native * ?, raise_target = raise_target_native * ?,
        dex_eth = dex_quote_native * ?, creator_fees = creator_fees_native * ?, rewards_paid = rewards_paid_native * ? WHERE quote = ?`,
      rate, rate, rate, rate, rate, rate, rate, q.address,
    );
    valuedAt.set(q.address, rate);
    if (r.changes) changed = true;
  }
  return changed;
}

/** Every wait inside a round has its limit, so none should take this long; if one does, a new one takes over. */
const ROUND_MS = 3 * 60_000;

export function startSync() {
  const loop = async () => {
    const t0 = Date.now();
    const first = !ready;
    let timer: NodeJS.Timeout | undefined;
    const tooLong = new Promise<never>((_, no) => {
      if (!first) timer = setTimeout(() => no(new Error(`a round took over ${ROUND_MS / 60_000} minutes, starting a new one`)), ROUND_MS);
    });
    try {
      await Promise.race([tick(), tooLong]);
      if (first && ready) console.log(`sync: first copy done in ${Math.round((Date.now() - t0) / 1000)} s, block ${head}`);
    } catch (e) {
      console.error("sync:", (e as Error).message);
    }
    clearTimeout(timer);
    setTimeout(loop, CONFIG.pollMs);
  };
  void loop();
}
