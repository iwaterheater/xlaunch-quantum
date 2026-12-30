// Turns database rows into the answers the site expects (shapes in src/lib/types.ts).
// "eth" fields and every other quote amount are in OKB: the pair's amount at that pair's rate (see db.ts). Fields ending
// in _native carry the same amount in whole tokens of the pair, named by quote / quote_symbol / quote_decimals.
import { CONTRACTS, DEAD, LOCKERS, SUPPLY, TAX_FACTORIES, V3_FACTORIES, V3_FEE_BPS, ZERO, type Hex } from "../../src/config/contracts.ts";
import { quoteOr } from "../../src/config/quotes.ts";
import { positionsAbi } from "../../src/lib/chain/abis.ts";
import { client, inShort, refused } from "./chain.ts";
import { all, get } from "./db.ts";
import { quoteInOkb } from "./price.ts";

export const now = () => Math.floor(Date.now() / 1000);

export interface TokenRow {
  address: string;
  kind: "v3" | "tax";
  creator: string;
  recipient: string;
  name: string;
  symbol: string;
  quote: string;
  pool: string;
  curve: string;
  created_at: number;
  created_block: number;
  tx_hash: string;
  image: string;
  description: string;
  twitter: string;
  telegram: string;
  website: string;
  position_id: string;
  locker: string;
  creator_share_bps: number;
  buy_tax_bps: number;
  sell_tax_bps: number;
  dividend_bps: number;
  creator_bps: number;
  burn_bps: number;
  curve_fee_bps: number;
  distributor: string;
  curve_tokens: number;
  graduated: number;
  graduated_at: number | null;
  progress: number;
  price: number;
  price_native: number;
  initial_price: number;
  initial_price_native: number;
  raised: number;
  raised_native: number;
  raise_target: number;
  raise_target_native: number;
  tokens_left: number;
  dex_eth: number | null;
  dex_quote_native: number | null;
  dex_token: number | null;
  last_trade_at: number;
  burned: number;
  creator_fees: number;
  creator_fees_native: number;
  protocol_fees: number;
  rewards_paid: number;
  rewards_paid_native: number;
  hidden: number;
  quantum: number;
  vault: string;
}

export interface TradeRow {
  id: number;
  token: string;
  trader: string;
  is_buy: number;
  eth: number;
  eth_native: number;
  amount: number;
  price: number;
  price_native: number;
  fee: number;
  source: string;
  tx_hash: string;
  log_index: number;
  block: number;
  ts: number;
}

/** How the site names and shows a coin's pair token. */
export function quoteFields(quote: string | null | undefined) {
  const q = quoteOr(quote);
  return { quote: q.address, quote_symbol: q.symbol, quote_ticker: q.ticker, quote_decimals: q.decimals, quote_logo: q.logo };
}
/** Rows that carry their coin's `quote`, with the pair named as quoteFields does. */
export const withQuote = <T extends { quote: string }>(rows: T[]) => rows.map((x) => ({ ...x, ...quoteFields(x.quote) }));

export const tokenByAddress = (a: string) => get<TokenRow>("SELECT * FROM tokens WHERE address = ?", a);

// ---------- profiles ----------
export interface ProfileOut {
  address: string;
  name: string;
  avatar: string;
  banner: string;
  bio: string;
  /** Fingerprint of the quantum key the wallet named (quantum.ts). */
  pq?: string;
}
/** An uploaded image (/uploads/<hash>.<ext>): the only images profiles may show, so no outside server sees viewers. */
export const UPLOAD_PATH = /^\/uploads\/[0-9a-f]{32}\.(png|jpg|gif|webp)$/;
/** A banner color preset of the site (src/pages/profile/Banner.tsx). */
export const BANNER_PRESET = /^preset:\d$/;
export function profiles(addrs: Iterable<string>): Map<string, ProfileOut> {
  const list = [...new Set(addrs)];
  const out = new Map<string, ProfileOut>();
  for (let i = 0; i < list.length; i += 500) {
    const part = list.slice(i, i + 500);
    for (const r of all<ProfileOut>(`SELECT address, name, avatar, banner, bio FROM profiles WHERE address IN (${part.map(() => "?").join(",")})`, ...part))
      if (r.name || r.avatar || r.bio || r.banner) out.set(r.address, r);
    for (const k of all<{ address: string; fingerprint: string }>(
      `SELECT address, fingerprint FROM user_keys WHERE ended_at IS NULL AND (release_at IS NULL OR release_at > ?) AND address IN (${part.map(() => "?").join(",")})`,
      now(),
      ...part,
    ))
      out.set(k.address, { ...(out.get(k.address) ?? { address: k.address, name: "", avatar: "", banner: "", bio: "" }), pq: k.fingerprint });
  }
  return out;
}
export const profileOf = (a: string) => profiles([a]).get(a) ?? null;

// ---------- per-coin figures (volume, holders, old prices), recomputed at most every few seconds ----------
export interface TStat {
  volume: number;
  volume24h: number;
  volume1h: number;
  trades: number;
  trades24h: number;
  holders: number;
  price1h: number | null;
  price24h: number | null;
}
let statCache: { at: number; map: Map<string, TStat> } | null = null;
export const invalidateStats = () => {
  statCache = null;
};

/** Contracts that hold coins for everybody. A coin's own pool, curve and distributor are told apart per coin. */
const CONTRACT = new Map<string, string>([
  ...LOCKERS.map((l) => [l, "LP locker"] as [string, string]),
  [CONTRACTS.positions, "Uniswap"],
  [CONTRACTS.router, "Uniswap router"],
  [CONTRACTS.curveRouter, "XLaunch router"],
  ...[...V3_FACTORIES, ...TAX_FACTORIES].map((f) => [f, "XLaunch"] as [string, string]),
  [ZERO, "burn"],
  [DEAD, "burn"],
]);
export const SYSTEM = new Set(CONTRACT.keys());
/** What a holder of `t` is when it is a contract of the protocol, else null. */
export function contractLabel(a: string, t: Pick<TokenRow, "address" | "pool" | "curve" | "kind" | "distributor">): string | null {
  if (a === t.pool) return "Uniswap pool";
  if (a === t.curve) return "bonding curve";
  if (a === t.address) return "fees to pay out";
  if (a === t.distributor) return "dividends";
  return CONTRACT.get(a) ?? null;
}

export function tokenStats(): Map<string, TStat> {
  if (statCache && Date.now() - statCache.at < 5000) return statCache.map;
  const t = now();
  const map = new Map<string, TStat>();
  const s = (a: string) => {
    let x = map.get(a);
    if (!x) map.set(a, (x = { volume: 0, volume24h: 0, volume1h: 0, trades: 0, trades24h: 0, holders: 0, price1h: null, price24h: null }));
    return x;
  };
  for (const r of all<{ token: string; v: number; n: number }>("SELECT token, SUM(eth) v, COUNT(*) n FROM trades GROUP BY token")) {
    s(r.token).volume = r.v;
    s(r.token).trades = r.n;
  }
  for (const r of all<{ token: string; v: number; n: number }>("SELECT token, SUM(eth) v, COUNT(*) n FROM trades WHERE ts >= ? GROUP BY token", t - 86400)) {
    s(r.token).volume24h = r.v;
    s(r.token).trades24h = r.n;
  }
  for (const r of all<{ token: string; v: number }>("SELECT token, SUM(eth) v FROM trades WHERE ts >= ? GROUP BY token", t - 3600)) s(r.token).volume1h = r.v;
  // People only: the pool, the curve, the lockers and the burn address hold coins too, but nobody owns those.
  const system = [...SYSTEM];
  for (const r of all<{ token: string; n: number }>(
    `SELECT b.token, COUNT(*) n FROM balances b JOIN tokens k ON k.address = b.token
      WHERE b.holder NOT IN (k.pool, k.curve, k.address, k.distributor) AND b.holder NOT IN (${system.map(() => "?").join(",")}) GROUP BY b.token`,
    ...system,
  ))
    s(r.token).holders = r.n;
  const lastBefore = (ts: number) =>
    all<{ token: string; price: number }>(
      "SELECT token, price FROM (SELECT token, price, ROW_NUMBER() OVER (PARTITION BY token ORDER BY id DESC) rn FROM trades WHERE ts < ?) WHERE rn = 1",
      ts,
    );
  for (const r of lastBefore(t - 3600)) s(r.token).price1h = r.price;
  for (const r of lastBefore(t - 86400)) s(r.token).price24h = r.price;
  statCache = { at: Date.now(), map };
  return map;
}

const pct = (now: number, then: number) => (then > 0 ? (now / then - 1) * 100 : 0);

/** The creator's part of each trade, in bps of volume: of a V3 coin's pool fee, or of a dividend coin's own fee (after
 *  the platform's part of it, the burn left aside). */
export function creatorFeeBps(r: TokenRow): number {
  if (r.kind === "v3") return Math.round((V3_FEE_BPS * r.creator_share_bps) / 10_000);
  return Math.round((((r.buy_tax_bps + r.sell_tax_bps) / 2) * r.creator_bps) / 10_000);
}

/** A coin as the list and detail answers show it. */
export function tokenOut(r: TokenRow, st: TStat | undefined = tokenStats().get(r.address)) {
  const p1 = st?.price1h ?? r.initial_price;
  const p24 = st?.price24h ?? r.initial_price;
  return {
    address: r.address,
    kind: r.kind,
    /** Where it trades right now. */
    venue: r.kind === "v3" ? "v3" : r.graduated ? "v2" : "curve",
    creator: r.creator,
    name: r.name,
    symbol: r.symbol,
    image: r.image,
    description: r.description,
    twitter: r.twitter,
    telegram: r.telegram,
    website: r.website,
    pool: r.pool,
    curve: r.curve,
    position_id: r.position_id,
    locker: r.locker,
    total_supply: SUPPLY,
    curve_supply: r.curve_tokens,
    real_eth: r.raised,
    real_token: r.tokens_left,
    raise_target: r.raise_target,
    price: r.price,
    initial_price: r.initial_price,
    graduated: !!r.graduated,
    graduated_at: r.graduated_at,
    created_at: r.created_at,
    created_block: r.created_block,
    tx_hash: r.tx_hash,
    last_trade_at: r.last_trade_at,
    dex_eth: r.dex_eth,
    dex_token: r.dex_token,
    creator_fee_bps: creatorFeeBps(r),
    creator_share_bps: r.creator_share_bps,
    creator_fee_recipient: r.recipient,
    creator_fees: r.creator_fees,
    /** A dividend coin's own fee and how it is split; null for a V3 coin, whose pool takes a flat 1%. */
    tax:
      r.kind === "tax"
        ? {
            buy_bps: r.buy_tax_bps,
            sell_bps: r.sell_tax_bps,
            dividend_bps: r.dividend_bps,
            creator_bps: r.creator_bps,
            burn_bps: r.burn_bps,
            curve_fee_bps: r.curve_fee_bps,
            distributor: r.distributor,
          }
        : null,
    hidden: !!r.hidden,
    /** Post-quantum signatures on its launch: 0 none, 1 the launchpad's, 2 the creator's own key too. */
    quantum: Math.max(0, r.quantum),
    /** A Quantum Launch: the creator's vault both signatures name for the creator's fees; else "". */
    vault: r.vault,
    rewards_paid: r.rewards_paid,
    burned: r.burned,
    // Over the whole supply, burned coins included, as DexScreener and the explorers count it.
    mcap: r.price * SUPPLY,
    start_mcap: r.initial_price * SUPPLY,
    progress: r.graduated ? 100 : r.progress,
    price1h: p1,
    price24h: p24,
    change1h: pct(r.price, p1),
    change24h: pct(r.price, p24),
    volume: st?.volume ?? 0,
    volume24h: st?.volume24h ?? 0,
    volume1h: st?.volume1h ?? 0,
    trades: st?.trades ?? 0,
    trades24h: st?.trades24h ?? 0,
    holders: st?.holders ?? 0,
    ...quoteFields(r.quote),
    price_native: r.price_native,
    initial_price_native: r.initial_price_native,
    real_eth_native: r.raised_native,
    raise_target_native: r.raise_target_native,
    dex_eth_native: r.dex_quote_native,
    mcap_native: r.price_native * SUPPLY,
    start_mcap_native: r.initial_price_native * SUPPLY,
    creator_fees_native: r.creator_fees_native,
    rewards_paid_native: r.rewards_paid_native,
  };
}

const SPARK_STEPS = [60, 120, 300, 600, 900];
/** Prices for the line on a card, over the last day or a younger token's whole life: the one it began that time with,
 *  the one at each step (a quarter of an hour, less for a younger token), and the newest. The steps stand on the clock,
 *  as candles do, so the line keeps its shape from one answer to the next. */
export function sparks(rows: TokenRow[]): Map<string, number[]> {
  const out = new Map<string, number[]>();
  if (!rows.length) return out;
  const end = now();
  const start = end - 86400;
  const st = tokenStats();
  const trades = all<{ token: string; price: number; ts: number }>(
    `SELECT token, price, ts FROM trades WHERE ts >= ? AND token IN (${rows.map(() => "?").join(",")}) ORDER BY id`,
    start,
    ...rows.map((r) => r.address),
  );
  const by = new Map<string, { price: number; ts: number }[]>();
  for (const x of trades) (by.get(x.token) ?? by.set(x.token, []).get(x.token)!).push(x);
  for (const r of rows) {
    const list = by.get(r.address) ?? [];
    let p = st.get(r.address)?.price24h ?? r.initial_price;
    let i = 0;
    const pts: number[] = [];
    const from = Math.max(start, r.created_at);
    const step = SPARK_STEPS.find((x) => (end - from) / x <= 96) ?? 900;
    const put = () => pts.push(Number(p.toPrecision(5))); // finer than a card can show, and half the bytes
    put();
    for (let edge = (Math.floor(from / step) + 1) * step; edge < end; edge += step) {
      while (i < list.length && list[i].ts < edge) p = list[i++].price;
      put();
    }
    // the last point takes every trade left, one stamped a moment ahead of our clock too
    if (i < list.length) p = list.at(-1)!.price;
    put();
    out.set(r.address, pts);
  }
  return out;
}

// ---------- positions ----------
export interface Agg {
  token: string;
  trader: string;
  buys: number;
  sells: number;
  bought: number;
  sold: number;
  spent: number;
  received: number;
  firstBuy: number | null;
  lastTrade: number;
  n: number;
}
const AGG = `SELECT token, trader, SUM(is_buy) buys, SUM(1 - is_buy) sells,
  SUM(CASE WHEN is_buy = 1 THEN amount ELSE 0 END) bought, SUM(CASE WHEN is_buy = 0 THEN amount ELSE 0 END) sold,
  SUM(CASE WHEN is_buy = 1 THEN eth ELSE 0 END) spent, SUM(CASE WHEN is_buy = 0 THEN eth ELSE 0 END) received,
  MIN(CASE WHEN is_buy = 1 THEN ts END) firstBuy, MAX(ts) lastTrade, COUNT(*) n FROM trades`;
export const aggByTrader = (trader: string) => all<Agg>(`${AGG} WHERE trader = ? GROUP BY token`, trader);
export const aggByToken = (token: string) => all<Agg>(`${AGG} WHERE token = ? GROUP BY trader`, token);

/** Profit and loss of one wallet in one coin, on average cost. */
export function position(a: Pick<Agg, "bought" | "sold" | "spent" | "received"> | undefined, balance: number, price: number) {
  const bought = a?.bought ?? 0;
  const sold = a?.sold ?? 0;
  const spent = a?.spent ?? 0;
  const received = a?.received ?? 0;
  const avg = bought > 0 ? spent / bought : 0;
  const realized = received - avg * Math.min(sold, bought);
  const held = Math.max(0, Math.min(balance, bought - sold));
  const costRemaining = avg * held;
  const value = balance * price;
  // Coins that came some other way (a transfer) have a value but no cost: they are not a profit.
  const unrealized = (bought > 0 ? held * price : 0) - costRemaining;
  const pnl = realized + unrealized;
  return { balance, spent, received, value, realized, unrealized, pnl, pnlPct: spent > 0 ? (pnl / spent) * 100 : 0, costRemaining, avg };
}

// ---------- creator fees still in the pool ----------
const MAX_128 = 2n ** 128n - 1n;
const feeCache = new Map<string, { at: number; native: number; burn: number }>();
/**
 * What a V3 coin's LP position has earned since its last collection: the pair side before the split, `native` in whole
 * pair tokens and `okb` at the pair's rate now, and the coins that a collection would burn. Read by asking the position
 * manager what `collect` would pay the locker.
 */
export async function pendingFees(r: TokenRow): Promise<{ native: number; okb: number; burn: number }> {
  const hit = feeCache.get(r.address);
  let v = hit && Date.now() - hit.at < 20_000 ? hit : null;
  if (!v) {
    v = { at: Date.now(), native: 0, burn: 0 };
    if (r.kind === "v3" && r.position_id && r.locker) {
      try {
        const { result } = await client.simulateContract({
          address: CONTRACTS.positions,
          abi: positionsAbi,
          functionName: "collect",
          args: [{ tokenId: BigInt(r.position_id), recipient: r.locker as Hex, amount0Max: MAX_128, amount1Max: MAX_128 }],
          account: r.locker as Hex,
        });
        const coinIs0 = BigInt(r.address) < BigInt(r.quote);
        const [coin, quote] = coinIs0 ? result : [result[1], result[0]];
        v.native = Number(quote) / 10 ** quoteOr(r.quote).decimals;
        v.burn = Number(coin) / 1e18;
      } catch (e) {
        console.error("pending fees", r.address, inShort(e));
        if (hit) v = { ...hit, at: Date.now() };
        else if (!refused(e)) throw e;
      }
    }
    feeCache.set(r.address, v);
    if (feeCache.size > 2000) feeCache.delete(feeCache.keys().next().value!);
  }
  return { native: v.native, okb: v.native * quoteInOkb(r.quote), burn: v.burn };
}
