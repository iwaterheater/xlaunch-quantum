// Dollar prices of OKB and of every pair's token, and each pair's rate in OKB, which amounts are stored in.
//
// OKB comes from CoinGecko, then OKX's own ticker, then its deep USD₮0 pool. The pair tokens come from the pools the
// site itself trades through (a stock against USDG or USDC, whichever is deeper; USDC against USD₮0), read on chain.
// About half of the stocks have next to nothing in those pools, and an empty pool keeps whatever price it was left at
// (COIN read $149 there while it traded at $99): those take the market price of the same tokenized stock from
// CoinGecko, times what one wrapped share holds.
//
// Refreshed every minute. A price, once known, is kept until a newer one comes: a failed refresh never zeroes it.
import { CONTRACTS, type Hex } from "../../src/config/contracts.ts";
import { NATIVE_QUOTE, QUOTES, type Quote } from "../../src/config/quotes.ts";
import { parseAbi } from "viem";
import { erc20Abi, poolAbi, uniFactoryAbi } from "../../src/lib/chain/abis.ts";
import { STOCK_POOLS } from "../../src/lib/chain/routes.ts";
import { client } from "./chain.ts";
import { getState, setState } from "./db.ts";

const good = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const prices = new Map<string, { usd: number; at: number }>();

// The last known prices, so a restart while a source is down still has something to show.
try {
  for (const [a, usd] of Object.entries(JSON.parse(getState("prices") ?? "{}"))) if (good(usd)) prices.set(a, { usd, at: 0 });
} catch {
  // nothing saved yet
}

async function getJson(url: string): Promise<unknown> {
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

const pools = new Map<string, Hex>();
async function poolOf(a: Hex, b: Hex, fee: number): Promise<Hex> {
  const key = `${a}-${b}-${fee}`;
  const hit = pools.get(key);
  if (hit) return hit;
  const p = (await client.readContract({ address: CONTRACTS.uniFactory, abi: uniFactoryAbi, functionName: "getPool", args: [a, b, fee] })).toLowerCase() as Hex;
  if (/^0x0+$/.test(p)) throw new Error(`no pool ${key}`);
  pools.set(key, p);
  return p;
}
type Coin = { address: Hex; decimals: number };
/** How many whole `b` one whole `a` is worth in their pool, and how much of `b` the pool holds. */
async function poolPrice(a: Coin, b: Coin, fee: number) {
  const pool = await poolOf(a.address, b.address, fee);
  const [slot, held] = await Promise.all([
    client.readContract({ address: pool, abi: poolAbi, functionName: "slot0" }),
    client.readContract({ address: b.address, abi: erc20Abi, functionName: "balanceOf", args: [pool] }),
  ]);
  const root = Number(slot[0]) / 2 ** 96;
  const raw = root * root; // smallest units of token1 per one of token0
  const perA = (BigInt(a.address) < BigInt(b.address) ? raw : 1 / raw) * 10 ** (a.decimals - b.decimals);
  return { price: perA, depth: Number(held) / 10 ** b.decimals };
}

/** The same stocks on CoinGecko, by our ticker. SpaceX isn't listed there: its pool is among the deepest. */
const COINGECKO: Record<string, string> = {
  NVDA: "nvidia-xstock",
  TSLA: "tesla-xstock",
  SPY: "sp500-xstock",
  CRCL: "circle-xstock",
  MSTR: "microstrategy-xstock",
  COIN: "coinbase-xstock",
  AAPL: "apple-xstock",
  META: "meta-xstock",
  GOOGL: "alphabet-xstock",
  AMZN: "amazon-xstock",
  MSFT: "microsoft-xstock",
  HOOD: "robinhood-xstock",
  PLTR: "palantir-xstock",
  GLD: "gold-xstock",
};
/** Below this many dollars of the stable coin in it, a pool's price is not taken. */
const MIN_DEPTH = 5_000;

const wrapperAbi = parseAbi(["function convertToAssets(uint256 shares) view returns (uint256)"]);
/** What one wrapped share holds of the tokenized stock: 1, or a little more once dividends have gone in. */
const ratios = new Map<string, { x: number; at: number }>();
async function sharesOf(q: Quote): Promise<number> {
  const hit = ratios.get(q.address);
  if (hit && Date.now() - hit.at < 3_600_000) return hit.x;
  const x = Number(await client.readContract({ address: q.address, abi: wrapperAbi, functionName: "convertToAssets", args: [10n ** 18n] })) / 1e18;
  if (!good(x)) return hit?.x ?? 1;
  ratios.set(q.address, { x, at: Date.now() });
  return x;
}

const OKB = { address: CONTRACTS.wokb, decimals: 18 };
const USDT0 = { address: CONTRACTS.usdt0, decimals: 6 };
const USDG = { address: CONTRACTS.usdg, decimals: 6 };

/** Dollar prices from CoinGecko, by its ids: OKB and every stock in one request. */
async function coinGecko(): Promise<Map<string, number>> {
  const ids = ["okb", ...Object.values(COINGECKO)];
  const j = (await getJson(`https://api.coingecko.com/api/v3/simple/price?ids=${ids.join(",")}&vs_currencies=usd`)) as Record<string, { usd?: number }>;
  return new Map(ids.flatMap((id) => (good(j[id]?.usd) ? [[id, j[id].usd!] as [string, number]] : [])));
}

async function okbUsd(cg: Map<string, number>): Promise<number> {
  const v = cg.get("okb");
  if (v) return v;
  try {
    const j = (await getJson("https://www.okx.com/api/v5/market/ticker?instId=OKB-USDT")) as { data?: { last?: string }[] };
    const last = Number(j.data?.[0]?.last);
    if (good(last)) return last;
  } catch {}
  return (await poolPrice(OKB, USDT0, 500)).price;
}

/** Dollars of stable coin in the pool a pair's token is best reached through, by address: how much OKB can be turned
 *  into it (and back) at a fair price. */
const depths = new Map<string, number>();

async function fetchUsd(): Promise<Map<string, number>> {
  const got = new Map<string, number>();
  const cg = await coinGecko().catch(() => new Map<string, number>());
  // USDG and USDC are worth a dollar within a tenth of a cent; their own pools say how exactly.
  const peg = async (c: Coin) => {
    const p = await poolPrice(c, USDT0, 100).catch(() => null);
    return p && p.depth > MIN_DEPTH && p.price > 0.9 && p.price < 1.1 ? { usd: p.price, depth: p.depth } : { usd: 1, depth: p?.depth ?? 0 };
  };
  // USDC's peg is read here because the USDG/USD₮0 pool may be gone one day: each stands on its own.
  const usdcToken = QUOTES.find((q) => q.kind === "stable")!;
  const [usdg, usdc] = await Promise.all([peg(USDG), peg(usdcToken)]);
  got.set(usdcToken.address, usdc.usd);
  depths.set(usdcToken.address, usdc.depth);
  await Promise.all([
    okbUsd(cg)
      .then((v) => void got.set(CONTRACTS.wokb, v))
      .catch(() => {}),
    ...QUOTES.filter((q) => q.kind === "stock").map(async (q: Quote) => {
      const pools = (
        await Promise.all(
          STOCK_POOLS.map(async (p) => {
            const isUsdc = p.stable === CONTRACTS.usdc;
            const at = await poolPrice(q, isUsdc ? usdcToken : USDG, p.fee).catch(() => null);
            return at && { usd: at.price * (isUsdc ? usdc.usd : usdg.usd), depth: at.depth };
          }),
        )
      ).filter((p) => p !== null);
      const best = pools.sort((a, b) => b.depth - a.depth)[0];
      if (pools.length) depths.set(q.address, best.depth);
      if (best && best.depth >= MIN_DEPTH && good(best.usd)) return void got.set(q.address, best.usd);
      const market = cg.get(COINGECKO[q.ticker] ?? "");
      if (market) return void got.set(q.address, market * (await sharesOf(q).catch(() => 1)));
      // Nothing better: an empty pool's own price, but never over a price known from before.
      if (best && good(best.usd) && !prices.has(q.address)) got.set(q.address, best.usd);
    }),
  ]);
  return got;
}

const listeners: (() => void)[] = [];
/** Called after every refresh that brought prices. */
export const onPrices = (l: () => void) => listeners.push(l);

let inflight: Promise<void> | null = null;
let saidAt = 0;
/** Fetches all prices now (callers during a fetch share it). */
export function refreshPrices(): Promise<void> {
  return (inflight ??= (async () => {
    try {
      const got = await fetchUsd();
      const at = Date.now();
      for (const [a, usd] of got) prices.set(a, { usd, at });
      const lost = QUOTES.filter((q) => !got.has(q.address)).map((q) => q.symbol);
      if (lost.length && at - saidAt > 600_000) {
        console.warn(`prices: no source has ${lost.join(", ")} right now; keeping the last known`);
        saidAt = at;
      }
      if (got.size) {
        setState("prices", JSON.stringify(Object.fromEntries([...prices].map(([a, p]) => [a, p.usd]))));
        for (const l of listeners) {
          try {
            l();
          } catch (e) {
            console.error("prices:", (e as Error).stack ?? e);
          }
        }
      }
    } finally {
      inflight = null;
    }
  })());
}

export const coinUsd = () => prices.get(NATIVE_QUOTE.address)?.usd ?? 0;
/** Dollar price of the pair token at `address`, 0 while unknown. */
export const quoteUsd = (address: string) => prices.get(address)?.usd ?? 0;
/** Dollars of stable coin where a pair's token is traded for OKB; 0 when it has no such pool. */
export const quoteDepth = (address: string) => (address === NATIVE_QUOTE.address ? null : Math.round(depths.get(address) ?? 0));
/** OKB per one whole pair token: 1 for OKB, 0 while either price is unknown. */
export function quoteInOkb(address: string): number {
  if (address === NATIVE_QUOTE.address) return 1;
  const okb = coinUsd();
  const q = quoteUsd(address);
  return okb > 0 && q > 0 ? q / okb : 0;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Resolves once the OKB rate of every pair in `addresses` is known; until then it keeps refreshing. */
export async function waitForRates(addresses: Iterable<string>): Promise<void> {
  const want = [...new Set(addresses)];
  for (let delay = 3_000; ; delay = Math.min(delay * 2, 60_000)) {
    const missing = want.filter((a) => !(quoteInOkb(a) > 0));
    if (!missing.length) return;
    await refreshPrices().catch(() => {});
    const left = missing.filter((a) => !(quoteInOkb(a) > 0));
    if (!left.length) return;
    console.warn(`prices: no OKB rate for ${left.join(", ")}; waiting ${delay / 1000} s`);
    await sleep(delay);
  }
}

/** Starts the minute refresh; resolves after the first one (or 15 s, whichever is first). */
export function startPrices(): Promise<void> {
  setInterval(() => refreshPrices().catch(() => {}), 60_000).unref();
  return Promise.race([refreshPrices().catch(() => {}), sleep(15_000)]);
}
