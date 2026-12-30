// How OKB reaches a pair's token through Uniswap, so a coin on any pair can be bought with OKB and sold for it in one
// transaction. Shared by the site and the API, so it reads no environment.
//
// There is no OKB pool against a stock at any fee, so the way goes through two stables: OKB -0.05%-> USD₮0 -0.01%-> a
// second stable -0.05%-> the stock. Which second stable depends on the stock, and it moves with whoever provides the
// liquidity: measured on 2026-12-27, NVDA, SPCX, SPY, META and MSFT are deep against USDG, TSLA and AAPL against USDC
// (their USDG pools hold a few dollars: 1 OKB sent that way came out as 3% of its worth). So every known way is listed
// here and the trade takes the one that quotes best at that moment (lib/chain/swap.ts); nothing assumes one of them.
//
// USDC, a pair of its own, is one hop shorter: OKB -> USD₮0 -> USDC. It has no USDG pool at all.
import { CONTRACTS, V3_FEE, type Hex } from "../../config/contracts";
import { findQuote } from "../../config/quotes";

/** One pool on the way: the token it starts from and its fee. */
export interface Hop {
  token: Hex;
  fee: number;
}
/** A way from OKB to a pair's token: the pools crossed, in order, up to the pair's token itself. Empty for OKB. */
export type Bridge = readonly Hop[];

/** OKB to USD₮0, and on to either second stable: a hop names the token it starts from, so both ways read alike. */
const TO_STABLE: Bridge = [
  { token: CONTRACTS.wokb, fee: 500 },
  { token: CONTRACTS.usdt0, fee: 100 },
];

/** The stables a stock trades against on X Layer, and the fee of those pools. The API reads their depth too. */
export const STOCK_POOLS = [
  { stable: CONTRACTS.usdg, symbol: "USDG", fee: 500 },
  { stable: CONTRACTS.usdc, symbol: "USDC", fee: 500 },
] as const;

const TO_STOCK: readonly Bridge[] = STOCK_POOLS.map((p) => [...TO_STABLE, { token: p.stable, fee: p.fee }]);

/** Every known way from OKB to a pair's token: one empty way for the OKB pair, none for a token we don't know. */
export function bridges(quote: string): readonly Bridge[] {
  const q = findQuote(quote);
  if (!q) return [];
  return q.kind === "native" ? [[]] : q.kind === "stable" ? [TO_STABLE] : TO_STOCK;
}

const SYMBOLS: Record<string, string> = { [CONTRACTS.wokb]: "OKB", [CONTRACTS.usdt0]: "USD₮0", [CONTRACTS.usdg]: "USDG", [CONTRACTS.usdc]: "USDC" };
/** The tokens a way passes, for the trade panel: ["OKB", "USD₮0", "USDC"]. */
export const bridgeSymbols = (b: Bridge): string[] => b.map((h) => SYMBOLS[h.token] ?? "?");

/** Uniswap's packed path: token (20 bytes), fee (3 bytes), token... */
function encode(parts: (Hex | number)[]): Hex {
  let out = "0x";
  for (const p of parts) out += typeof p === "number" ? p.toString(16).padStart(6, "0") : p.slice(2).toLowerCase();
  return out as Hex;
}

const forward = (b: Bridge) => b.flatMap((h) => [h.token, h.fee] as (Hex | number)[]);
const backward = (b: Bridge) => [...b].reverse().flatMap((h) => [h.fee, h.token] as (Hex | number)[]);

/** OKB to the pair's token, stopping there. */
export const pathToQuote = (b: Bridge, quote: Hex): Hex => encode([...forward(b), quote]);
/** The pair's token back to OKB. */
export const pathFromQuote = (b: Bridge, quote: Hex): Hex => encode([quote, ...backward(b)]);
/** OKB all the way to a V3 coin. */
export const pathToToken = (b: Bridge, quote: Hex, token: Hex): Hex => encode([...forward(b), quote, V3_FEE, token]);
/** A V3 coin all the way to OKB. */
export const pathFromToken = (b: Bridge, quote: Hex, token: Hex): Hex => encode([token, V3_FEE, quote, ...backward(b)]);
