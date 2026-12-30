import { formatUnits, parseUnits } from "viem";

/** Raw units as a float. */
export const fromUnits = (x: bigint, decimals = 18): number => Number(formatUnits(x, decimals));
/** A decimal string of raw units, exact: "0.1234". */
export const unitsText = (x: bigint, decimals = 18): string => formatUnits(x, decimals);

/** What someone typed as raw units; 0 for anything that isn't a positive amount. More decimals than the coin has are
 *  cut, never rounded up. */
export function toUnits(text: string, decimals = 18): bigint {
  const m = /^(\d*)(?:\.(\d*))?$/.exec(text.trim());
  if (!m || !(m[1] || m[2])) return 0n;
  return parseUnits(`${m[1] || "0"}.${(m[2] ?? "").slice(0, decimals) || "0"}`, decimals);
}

/** A decimal string cut to at most `d` decimals, trailing zeros dropped. */
export function trimDecimals(s: string, d: number): string {
  const [i, f = ""] = s.split(".");
  const frac = f.slice(0, d).replace(/0+$/, "");
  return frac ? `${i}.${frac}` : i;
}
