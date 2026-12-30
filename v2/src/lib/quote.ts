import { CONTRACTS } from "@/config/contracts";
import { NATIVE_QUOTE, QUOTES, quoteOr, type Quote } from "@/config/quotes";

// The pairs a coin can launch and trade against, as pages use them. config/quotes.ts holds the list.

export type { Quote };
export { NATIVE_QUOTE, QUOTES };

/** What a coin trades against. */
export const tokenQuote = (tk: { quote?: string | null }): Quote => quoteOr(tk.quote);

/** True for the OKB pair: its coins are paid for with OKB itself, which is also what gas costs. */
export const isNative = (q: Pick<Quote, "address">) => q.address === CONTRACTS.wokb;

/** Buy amounts the trade panel and the launch form offer: roughly 5, 10, 50 and 100 dollars of each. */
const PRESETS: Record<string, string[]> = {
  OKB: ["0.05", "0.1", "0.5", "1"],
  USDC: ["5", "10", "50", "100"],
};
/** Dollars per token the stock presets are worked out from, rounded: they only have to land near a sensible amount. */
export function buyPresetsOf(q: Pick<Quote, "ticker" | "kind">, usd = 0): string[] {
  if (PRESETS[q.ticker]) return PRESETS[q.ticker];
  const unit = usd > 0 ? usd : 300;
  return [5, 10, 50, 100].map((d) => String(Number((d / unit).toPrecision(1))));
}

/** A figure the API may also send in the pair's own token: the number, or undefined when it isn't there. */
export function nativeOf(v: number | string | null | undefined): number | undefined {
  if (v == null || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}
