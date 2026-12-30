// Quotes and transactions for one coin, wherever it trades: its Uniswap V3 pool, its curve (dividend coins before
// graduation), or its Uniswap V2 pair (after). A trade pays with, or is paid in, either the coin's pair token or OKB.
// For any pair but OKB itself, OKB crosses Uniswap on the way (routes.ts): every known way is quoted at once and the
// best one is taken.
//
// Nothing here talks to a wallet. `readMarket` reads the coin's market, `quoteTrade` says what an amount gives,
// `buildTrade` turns that into the one transaction to sign and the approval it needs first.
import { encodeFunctionData, type Hex } from "viem";
import { CONTRACTS, ROUTER_SELF, V3_FEE } from "@/config/contracts";
import type { Token, Venue } from "@/lib/types";
import { coinAbi, curveAbi, curveRouterAbi, pairAbi, poolAbi, quoterAbi, routerAbi, taxTokenAbi } from "./abis";
import { chain } from "./client";
import { bridges, pathFromQuote, pathFromToken, pathToQuote, pathToToken, type Bridge } from "./routes";
import type { Tx } from "./wallet";

export type Side = "buy" | "sell";
/** What a trade pays with (a buy) or is paid in (a sell). For a coin on the OKB pair both mean OKB. */
export type Via = "okb" | "pair";
/** What this file needs to know about a coin. */
export type Tradable = Pick<Token, "address" | "kind" | "pool" | "curve" | "quote" | "graduated">;

const BPS = 10_000n;
const Q96 = 2 ** 96;
const isNative = (tk: Pick<Tradable, "quote">) => tk.quote === CONTRACTS.wokb;

/** The way through OKB and back for a coin whose curve is priced in OKB: the curve's router only takes OKB that has
 *  crossed a pool, so it crosses the deepest one there and back instead of asking people to wrap OKB first. */
const LOOP: Bridge = [
  { token: CONTRACTS.wokb, fee: 500 },
  { token: CONTRACTS.usdt0, fee: 500 },
];
/** What is left after the loop: two fees of 0.05%. The way back undoes the price move of the way there, which the
 *  quoter can't see (it quotes each hop on an untouched pool), so this is worked out rather than quoted. */
const throughLoop = (amount: bigint) => ({ bridge: LOOP, out: (amount * 9_990n) / BPS });

/** Whether a coin on this pair can be paid for with OKB at all. */
export const canRoute = (quote: string) => bridges(quote).some((b) => b.length > 0);

// ---------------------------------------------------------------- the market
interface V3Market {
  venue: "v3";
  sqrt: bigint;
  /** The coin sorts before its pair's token, so the pool counts the pair's token per coin. */
  coinIs0: boolean;
  /** The most one wallet may hold during the first minutes, or null when there is no such limit now. */
  cap: bigint | null;
}
interface CurveMarket {
  venue: "curve";
  token: bigint;
  quote: bigint;
  /** Coins the curve still has to sell. */
  left: bigint;
  /** Everything a buy or a sell pays, in basis points: the curve's fee and the coin's tax. */
  buyBps: bigint;
  sellBps: bigint;
}
interface V2Market {
  venue: "v2";
  token: bigint;
  quote: bigint;
  /** The coin's tax; the pair's own 0.3% comes on top. */
  buyBps: bigint;
  sellBps: bigint;
  /** The gathered tax this coin may sell into the pair right before the next sell. */
  waiting: bigint;
}
export type Market = V3Market | CurveMarket | V2Market;

const read = chain;
const hex = (a: string) => a as Hex;

/** The coin's market right now, straight from the chain. */
export async function readMarket(tk: Tradable): Promise<Market> {
  const c = read();
  if (tk.kind !== "tax") {
    const [slot, active, cap] = await Promise.all([
      c.readContract({ address: hex(tk.pool), abi: poolAbi, functionName: "slot0" }),
      c.readContract({ address: hex(tk.address), abi: coinAbi, functionName: "restrictionsActive" }).catch(() => false),
      c.readContract({ address: hex(tk.address), abi: coinAbi, functionName: "maxWalletAmount" }).catch(() => 0n),
    ]);
    return { venue: "v3", sqrt: slot[0], coinIs0: tk.address < tk.quote, cap: active && cap > 0n ? cap : null };
  }
  const curve = { address: hex(tk.curve), abi: curveAbi } as const;
  const coin = { address: hex(tk.address), abi: taxTokenAbi } as const;
  const [graduated, token, quote, left, fee, buyTax, sellTax, pair] = await Promise.all([
    c.readContract({ ...curve, functionName: "graduated" }),
    c.readContract({ ...curve, functionName: "virtualToken" }),
    c.readContract({ ...curve, functionName: "virtualQuote" }),
    c.readContract({ ...curve, functionName: "tokensLeft" }),
    c.readContract({ ...curve, functionName: "TRADE_FEE_BPS" }),
    c.readContract({ ...curve, functionName: "BUY_TAX_BPS" }),
    c.readContract({ ...curve, functionName: "SELL_TAX_BPS" }),
    c.readContract({ ...coin, functionName: "pair" }),
  ]);
  if (!graduated) return { venue: "curve", token, quote, left, buyBps: BigInt(fee + buyTax), sellBps: BigInt(fee + sellTax) };
  const [reserves, token0, gathered, threshold, burn] = await Promise.all([
    c.readContract({ address: pair, abi: pairAbi, functionName: "getReserves" }),
    c.readContract({ address: pair, abi: pairAbi, functionName: "token0" }),
    c.readContract({ address: hex(tk.address), abi: coinAbi, functionName: "balanceOf", args: [hex(tk.address)] }),
    c.readContract({ ...coin, functionName: "swapThreshold" }),
    c.readContract({ ...coin, functionName: "burnBps" }),
  ]);
  const coinIs0 = token0.toLowerCase() === tk.address;
  const reserve = coinIs0 ? reserves[0] : reserves[1];
  // At most half a percent of the pool at a time, less the part that is burned instead (XLaunchTaxToken._liquidate).
  const slice = (reserve * 50n) / BPS;
  const amount = gathered < threshold ? 0n : gathered < slice ? gathered : slice;
  return {
    venue: "v2",
    token: reserve,
    quote: coinIs0 ? reserves[1] : reserves[0],
    buyBps: BigInt(buyTax),
    sellBps: BigInt(sellTax),
    waiting: amount - (amount * BigInt(burn)) / BPS,
  };
}

/** Pair tokens per coin, both in raw units, before any fee. */
export function spotOf(m: Market): number {
  if (m.venue === "v3") {
    const p = (Number(m.sqrt) / Q96) ** 2;
    return m.coinIs0 ? p : 1 / p;
  }
  return Number(m.quote) / Number(m.token);
}

// ---------------------------------------------------------------- math of our own venues
const ceilDiv = (a: bigint, b: bigint) => (a === 0n ? 0n : (a - 1n) / b + 1n);

/** XLaunchCurve.buyFor, to the unit: coins out, and what the last buy gets back once the curve has none left. */
function curveBuy(m: CurveMarket, amount: bigint): { out: bigint; refund: bigint } {
  const net = amount - (amount * m.buyBps) / BPS;
  const k = m.token * m.quote;
  const out = m.token - ceilDiv(k, m.quote + net);
  if (out <= m.left) return { out, refund: 0n };
  const used = ceilDiv(k, m.token - m.left) - m.quote;
  const rest = amount - used;
  const charged = (used * m.buyBps) / (BPS - m.buyBps);
  return { out: m.left, refund: rest > charged ? rest - charged : 0n };
}
function curveSell(m: CurveMarket, amount: bigint): bigint {
  const gross = m.quote - ceilDiv(m.token * m.quote, m.token + amount);
  return gross - (gross * m.sellBps) / BPS;
}
/** Uniswap V2 with a coin that takes its tax out of what moves: after the pair on a buy, before it on a sell. */
const v2Out = (input: bigint, rIn: bigint, rOut: bigint) => (input * 997n * rOut) / (rIn * 1000n + input * 997n);
const v2Buy = (m: V2Market, amount: bigint) => {
  const out = v2Out(amount, m.quote, m.token);
  return out - (out * m.buyBps) / BPS;
};
/** A coin sells its gathered tax into the pair just before somebody's sell, at most once in five minutes. There is no
 *  telling from outside whether this sell is the one, so it is counted as if it were: a sell gives this or a little
 *  more, never less. */
const v2Sell = (m: V2Market, amount: bigint) => {
  const taken = m.waiting ? v2Out(m.waiting, m.token, m.quote) : 0n;
  return v2Out(amount - (amount * m.sellBps) / BPS, m.token + m.waiting, m.quote - taken);
};

// ---------------------------------------------------------------- quoting
export interface TradeQuote {
  /** What comes out: coins for a buy, the pair's token or OKB for a sell. */
  out: bigint;
  /** The pair's token that goes into the coin's market (a buy) or comes out of it (a sell). */
  pair: bigint;
  /** The way through Uniswap, for a trade in OKB that needs one. */
  bridge?: Bridge;
  /** What the coin's own market takes from the price beyond its fees, 0..1. */
  impact?: number;
  /** The pair's token handed back because the curve had fewer coins left than that buys. */
  refund: bigint;
  /** This buy takes the curve's last coins, which opens the pool in the same transaction. */
  graduates: boolean;
}

/** Thrown when an amount gives nothing: too small, or no pool on the way holds enough. */
export class NoQuoteError extends Error {
  code = "no-quote" as const;
  constructor() {
    super("No market for this amount");
    this.name = "NoQuoteError";
  }
}

async function quotePath(path: Hex, amount: bigint): Promise<{ out: bigint; after: readonly bigint[] }> {
  const { result } = await read().simulateContract({ address: CONTRACTS.quoter, abi: quoterAbi, functionName: "quoteExactInput", args: [path, amount] });
  return { out: result[0], after: result[1] };
}
async function quoteSingle(tokenIn: string, tokenOut: string, amount: bigint): Promise<{ out: bigint; after: bigint }> {
  const { result } = await read().simulateContract({
    address: CONTRACTS.quoter,
    abi: quoterAbi,
    functionName: "quoteExactInputSingle",
    args: [{ tokenIn: hex(tokenIn), tokenOut: hex(tokenOut), amountIn: amount, fee: V3_FEE, sqrtPriceLimitX96: 0n }],
  });
  return { out: result[0], after: result[1] };
}

/** Quotes one path per way and returns the best of those that answered. */
async function best(ways: readonly Bridge[], pathOf: (b: Bridge) => Hex, amount: bigint): Promise<{ bridge: Bridge; out: bigint; after: readonly bigint[] }> {
  if (amount <= 0n) throw new NoQuoteError();
  const all = await Promise.allSettled(ways.map((b) => quotePath(pathOf(b), amount)));
  let top: { bridge: Bridge; out: bigint; after: readonly bigint[] } | undefined;
  all.forEach((r, i) => {
    if (r.status === "fulfilled" && r.value.out > 0n && (!top || r.value.out > top.out)) top = { bridge: ways[i], ...r.value };
  });
  if (top) return top;
  // Every way failed. When the node said "reverted" there is no liquidity; anything else is the node's trouble.
  const why = all.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
  if (why && !/revert/i.test(String((why.reason as Error)?.message))) throw why.reason;
  throw new NoQuoteError();
}

/** What the average price of a V3 trade lost to moving the pool, from the price before and after: the pool's
 *  liquidity is one position, so the average is the geometric mean of the two. */
const v3Impact = (before: bigint, after: bigint) => {
  const r = Number(before) / Number(after);
  return Math.max(0, 1 - Math.min(r, 1 / r));
};
/** The same for a constant product, from what went in (after fees) and the reserve it met. */
const cpImpact = (input: bigint, reserve: bigint) => Number(input) / (Number(reserve) + Number(input));

/** What `amount` gives: of OKB or the pair's token for a buy, of the coin for a sell. */
export async function quoteTrade(tk: Tradable, m: Market, side: Side, amount: bigint, via: Via): Promise<TradeQuote> {
  if (amount <= 0n) throw new NoQuoteError();
  const quote = hex(tk.quote);
  const token = hex(tk.address);
  const native = isNative(tk);
  const routed = via === "okb" && !native;
  const none = { refund: 0n, graduates: false };

  if (m.venue === "v3") {
    if (!routed) {
      const q = side === "buy" ? await quoteSingle(quote, token, amount) : await quoteSingle(token, quote, amount);
      if (q.out <= 0n) throw new NoQuoteError();
      return { out: q.out, pair: side === "buy" ? amount : q.out, impact: v3Impact(m.sqrt, q.after), ...none };
    }
    if (side === "buy") {
      // the whole way for the coins, and the way without its last pool for the pair's token that reaches that pool
      const ways = bridges(quote);
      const [full, part] = await Promise.all([best(ways, (b) => pathToToken(b, quote, token), amount), Promise.allSettled(ways.map((b) => quotePath(pathToQuote(b, quote), amount)))]);
      const mid = part[ways.indexOf(full.bridge)];
      return { out: full.out, pair: mid.status === "fulfilled" ? mid.value.out : 0n, bridge: full.bridge, impact: v3Impact(m.sqrt, full.after[full.after.length - 1]), ...none };
    }
    const [full, own] = await Promise.all([best(bridges(quote), (b) => pathFromToken(b, quote, token), amount), quoteSingle(token, quote, amount)]);
    return { out: full.out, pair: own.out, bridge: full.bridge, impact: v3Impact(m.sqrt, own.after), ...none };
  }

  // The curve and the V2 pair are our own arithmetic; only the way to or from OKB is quoted.
  const viaLoop = m.venue === "curve" && native;
  if (side === "buy") {
    const way = viaLoop ? throughLoop(amount) : routed ? await best(bridges(quote), (b) => pathToQuote(b, quote), amount) : undefined;
    const pair = way?.out ?? amount;
    if (m.venue === "curve") {
      const { out, refund } = curveBuy(m, pair);
      if (out <= 0n) throw new NoQuoteError();
      const spent = pair - refund;
      return { out, pair: spent, bridge: way?.bridge, impact: cpImpact(spent - (spent * m.buyBps) / BPS, m.quote), refund, graduates: out === m.left };
    }
    const out = v2Buy(m, pair);
    if (out <= 0n) throw new NoQuoteError();
    return { out, pair, bridge: way?.bridge, impact: cpImpact(pair, m.quote), ...none };
  }
  const pair = m.venue === "curve" ? curveSell(m, amount) : v2Sell(m, amount);
  if (pair <= 0n) throw new NoQuoteError();
  const way = viaLoop ? throughLoop(pair) : routed ? await best(bridges(quote), (b) => pathFromQuote(b, quote), pair) : undefined;
  return { out: way?.out ?? pair, pair, bridge: way?.bridge, impact: cpImpact(amount, m.token), ...none };
}

// ---------------------------------------------------------------- building
export interface Order {
  tx: Tx;
  /** The allowance the trade needs first: an ERC-20 is pulled by a contract, OKB travels with the transaction. */
  approve?: { token: string; spender: string };
}

// A curve trade pays the platform, the holders and the creator on the way, and the last buy also opens the pool
// (3.3M gas measured). A pair trade may first sell the tax the coin has gathered. An estimate made a moment before
// can miss any of that, so these get a fixed limit; what isn't used isn't charged.
const GAS = { curveBuy: 5_000_000n, curveSell: 2_200_000n, v2Buy: 1_500_000n, v2Sell: 3_000_000n };

/** Who pulls what in this trade, or undefined when nothing has to be approved. */
export function spenderOf(tk: Tradable, venue: Venue, side: Side, via: Via): Order["approve"] {
  const native = isNative(tk);
  if (side === "buy") {
    if (native || via === "okb") return undefined;
    return { token: tk.quote, spender: venue === "curve" ? tk.curve : CONTRACTS.router };
  }
  const spender = venue !== "curve" ? CONTRACTS.router : native || via === "okb" ? CONTRACTS.curveRouter : tk.curve;
  return { token: tk.address, spender };
}

/** The transaction for a quoted trade: `min` is the least it may give before it reverts. */
export function buildTrade(tk: Tradable, m: Market, side: Side, amount: bigint, via: Via, q: TradeQuote, min: bigint, user: string): Order {
  const quote = hex(tk.quote);
  const token = hex(tk.address);
  const me = hex(user);
  const native = isNative(tk);
  const inOkb = native || via === "okb";
  const approve = spenderOf(tk, m.venue, side, via);
  const value = side === "buy" && inOkb ? amount : undefined;
  const router = (data: Hex, gas?: bigint): Order => ({ tx: { to: CONTRACTS.router, data, value, gas }, approve });
  const call = {
    single: (tokenIn: Hex, tokenOut: Hex, recipient: Hex, least: bigint) =>
      encodeFunctionData({ abi: routerAbi, functionName: "exactInputSingle", args: [{ tokenIn, tokenOut, fee: V3_FEE, recipient, amountIn: amount, amountOutMinimum: least, sqrtPriceLimitX96: 0n }] }),
    path: (path: Hex, recipient: Hex, amountIn: bigint, least: bigint) =>
      encodeFunctionData({ abi: routerAbi, functionName: "exactInput", args: [{ path, recipient, amountIn, amountOutMinimum: least }] }),
    v2: (amountIn: bigint, least: bigint, path: Hex[], to: Hex) => encodeFunctionData({ abi: routerAbi, functionName: "swapExactTokensForTokens", args: [amountIn, least, path, to] }),
    /** The router's wrapped OKB, handed over as OKB. */
    unwrap: () => encodeFunctionData({ abi: routerAbi, functionName: "unwrapWETH9", args: [min, me] }),
    many: (data: Hex[]) => encodeFunctionData({ abi: routerAbi, functionName: "multicall", args: [data] }),
  };

  if (m.venue === "v3") {
    if (side === "buy") return router(q.bridge ? call.path(pathToToken(q.bridge, quote, token), me, amount, min) : call.single(quote, token, me, min));
    if (!inOkb) return router(call.single(token, quote, me, min));
    const swap = q.bridge ? call.path(pathFromToken(q.bridge, quote, token), ROUTER_SELF, amount, min) : call.single(token, quote, ROUTER_SELF, min);
    return router(call.many([swap, call.unwrap()]));
  }

  if (m.venue === "curve") {
    const curve = hex(tk.curve);
    if (side === "buy") {
      if (!inOkb) return { tx: { to: curve, data: encodeFunctionData({ abi: curveAbi, functionName: "buy", args: [amount, min] }), gas: GAS.curveBuy }, approve };
      const data = encodeFunctionData({ abi: curveRouterAbi, functionName: "buyWithNative", args: [curve, pathToQuote(q.bridge!, quote), min] });
      return { tx: { to: CONTRACTS.curveRouter, data, value, gas: GAS.curveBuy }, approve };
    }
    if (!inOkb) return { tx: { to: curve, data: encodeFunctionData({ abi: curveAbi, functionName: "sell", args: [amount, min] }), gas: GAS.curveSell }, approve };
    const data = encodeFunctionData({ abi: curveRouterAbi, functionName: "sellToNative", args: [curve, amount, pathFromQuote(q.bridge!, quote), min] });
    return { tx: { to: CONTRACTS.curveRouter, data, gas: GAS.curveSell }, approve };
  }

  if (side === "buy") {
    if (!q.bridge) return router(call.v2(amount, min, [quote, token], me), GAS.v2Buy);
    // OKB to the pair's token inside the router, then all of it (0 = "what you hold") into the pair
    return router(call.many([call.path(pathToQuote(q.bridge, quote), ROUTER_SELF, amount, 0n), call.v2(0n, min, [quote, token], me)]), GAS.v2Buy);
  }
  if (!inOkb) return router(call.v2(amount, min, [token, quote], me), GAS.v2Sell);
  const out = [call.v2(amount, 0n, [token, quote], ROUTER_SELF)];
  if (q.bridge) out.push(call.path(pathFromQuote(q.bridge, quote), ROUTER_SELF, 0n, 0n));
  return router(call.many([...out, call.unwrap()]), GAS.v2Sell);
}
