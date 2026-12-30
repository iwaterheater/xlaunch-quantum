import { ponder } from "ponder:registry";
import { UniswapV3PoolAbi } from "../abis/UniswapV3PoolAbi";
import { xLaunchCurveAbi } from "../abis/XLaunchCurveAbi";
import { xLaunchTaxTokenAbi } from "../abis/XLaunchTaxTokenAbi";
import {
  candle,
  feeClaim,
  graduation,
  holder,
  pool,
  token,
  trade,
} from "ponder:schema";

// =============================================================================
// XLaunch event handlers — reconstructed from the verified contract
// sources + the deployed indexer's introspected GraphQL schema. Every table in
// ponder.schema.ts is written by at least one handler below.
//
//   EventBus  (bonding-curve / V4 pipeline, singleton)
//     TokenCreated -> token
//     Trade        -> trade, token (running fields), candle
//     Graduated    -> graduation, token, pool
//     FeesClaimed  -> feeClaim, token (fee accounting)
//   V3Factory (direct-to-DEX launches)
//     TokenDeployed -> token
//     TokenLaunched -> token (pool/position), pool
//   V3Pool    (per direct launch, discovered via TokenLaunched.pool)
//     Swap         -> trade, token (running fields), candle
//   V3Locker  (permanent LP locker for direct launches)
//     Registered            -> token (feeRecipient, positionId)
//     RewardRecipientChanged-> token (feeRecipient)
//     FeesCollected         -> feeClaim (creator + protocol legs), token (fees)
//   CurveToken / V3Token (ERC20 clones)
//     Transfer     -> holder (authoritative balance source)
// =============================================================================

/**
 * Attaches a handler to a contract and to the same one of the upgradeable
 * factories, which ponder.config.ts watches as "<name>New" once they are set.
 */
const on = ((name: `${string}:${string}`, handler: never) => {
  const attach = ponder.on.bind(ponder) as (n: string, h: never) => void;
  attach(name, handler);
  if (process.env.UPGRADEABLE_START_BLOCK) attach(name.replace(":", "New:"), handler);
}) as unknown as typeof ponder.on;

const ZERO = "0x0000000000000000000000000000000000000000";

function lc(addr: string): string {
  return addr.toLowerCase();
}

/**
 * Wrapped native (WOKB) — the only pair token whose pool is quoted in the
 * chain's own currency, and the only one whose fees the locker unwraps to
 * native. Mirrors DEFAULT_WETH9 in contracts/script/Deploy.s.sol and honours
 * the same WETH9 override, so a deployment pointed at a different wrapper does
 * not silently drop through to the unknown-pair fallback below.
 */
const WRAPPED_NATIVE = lc(
  process.env.WETH9 ?? "0xe538905cf8410324e03A5A23C1c177a474D59b2b",
);

/**
 * Reserves a direct V3 launch must hold to count as graduated, in WHOLE units
 * of the pool's own quote token, keyed by lowercase pair-token address.
 *
 * There is no single number any more: 110 OKB and 45 wNVDAx are both ≈ $10,000,
 * but they are not the same quantity, and `realEthReserves` counts whichever
 * token the pool is quoted in. Each entry is a PRICE-DERIVED SNAPSHOT taken
 * 2026-08-07 and goes stale as OKB and the underlying stocks move; the owner
 * retunes by editing this table (and its two mirrors), not through an on-chain
 * oracle — there isn't one.
 *
 * THREE COPIES OF THIS TABLE MUST MOVE TOGETHER:
 *   - here (the indexer decides `graduated` / `curveProgressBps`),
 *   - web/lib/config.ts (the site draws the progress bar),
 *   - contracts/script/Deploy.s.sol `_pairSeeds` (the same rows, alongside the
 *     on-chain initialTick they were tuned with).
 * Deploy.s.sol is the authoring copy; the other two follow it.
 *
 * Graduation here is a milestone, not a migration: nothing moves on chain, the
 * coin just earns the badge. That is why only the token fields change and no
 * `graduation` row is written — that table belongs to the bonding-curve
 * pipeline, which ends by minting a fresh V4 position.
 */
const GRADUATION_PAIR_UNITS: Record<string, bigint> = {
  [WRAPPED_NATIVE]: 110n, // WOKB
  "0xa8ddb5cd96b5222afe198316e9a57caa642850d5": 45n, // wNVDAx
  "0x8e2eed8b8b5e13ea7bf38e50d7821d2c57309072": 77n, // wSPCXx
  "0xc3fdbe3a68ee5de461d30415a8165cf9aefe1171": 30n, // wTSLAx
  "0xe7e553cd128f0011777323a0b44a7b96ea1cb540": 13n, // wSPYx
  "0xb11134f14d5b94db60d4599dfdc3bf1bba2150e8": 150n, // wCRCLx
  "0x30987adf0b11dc698438a99ba04ec3a1ab2c7eab": 99n, // wMSTRx
  "0x44c7ed7ffdf8465c9d27f60aec845eed3d49d56e": 66n, // wCOINx
  "0x943bf64d566c32a2bcd41ac92fb63c111cc9de8f": 32n, // wAAPLx
  "0xe840946ffebcd66b7c4e95095effafadfa0d0e56": 17n, // wMETAx
  "0xf8c5308f80e459bb53d9ebe689854d9cbb2caa6f": 28n, // wGOOGLx
  "0x910cabde3eba7fc1ce64fd14bd680b9f60fa0f90": 36n, // wAMZNx
  "0x166fbe68274b6a47e025f4ba17388c539f1fa1d0": 20n, // wMSFTx
  "0x59801175a9b2248f9bf4ba7f82e17045c4672ec8": 105n, // wHOODx
  "0x4a2df09536f62341c9f946427d16414c04e21342": 59n, // wPLTRx
  "0x735f1509bff25e27cd442b9bfb231324648ead9b": 25n, // wGLDx
  /*
   * USDC, and the only row here that is not a wrapped share.
   *
   * It was simply missing, so every USDC-quoted coin fell to the default below
   * and drew its bar against 110 units while the site's own label promised
   * 10,000 — a coin looked graduated at about a ninetieth of the way there. The
   * indexer said so out loud on every launch ("not in GRADUATION_PAIR_UNITS")
   * and nobody was reading the logs.
   *
   * Six decimals rather than eighteen, which does not matter here: this table is
   * in WHOLE units and the scaling happens where it is consumed.
   */
  "0xb6ceceab302e2e4948951ee7843fc24e92933061": 10000n, // USDC
};

/**
 * Threshold for a pair token this build has never heard of — the owner can add
 * a LaunchConfig on chain without redeploying the indexer, and a coin whose bar
 * cannot be drawn is better than an indexer that crashes on it.
 *
 * 110 whole units is the WOKB target reused verbatim: arbitrary in dollar terms
 * for an unknown token, but finite and non-zero, so `curveProgressBps` stays
 * in range and never divides by zero. The fix is to add the row above, not to
 * tune this constant.
 */
const DEFAULT_GRADUATION_PAIR_UNITS = 110n;

/** Addresses already warned about, so an unknown pair logs once, not per swap. */
const warnedPairs = new Set<string>();

/**
 * Graduation bar in the pair token's SMALLEST unit.
 *
 * Scaled by the pair token's own `decimals()` rather than a hardcoded 1e18:
 * `realEthReserves` accumulates raw pool deltas, so the bar has to be in the
 * same raw units. All 16 seeded pairs are 18-decimals, which is why the
 * mirrored table in web/lib/config.ts can get away with a flat × 1e18.
 */
function graduationThreshold(
  pairToken: string | null,
  pairDecimals: number | null,
): bigint {
  const key = pairToken ? lc(pairToken) : "";
  const units = GRADUATION_PAIR_UNITS[key];
  if (units === undefined && !warnedPairs.has(key)) {
    warnedPairs.add(key);
    console.warn(
      `[graduation] pair token ${key || "(unset)"} is not in GRADUATION_PAIR_UNITS; ` +
        `falling back to ${DEFAULT_GRADUATION_PAIR_UNITS} whole units`,
    );
  }
  return (units ?? DEFAULT_GRADUATION_PAIR_UNITS) * 10n ** BigInt(pairDecimals ?? 18);
}

/**
 * Minimal ERC20 metadata reads. Hand-written rather than pulled from
 * contracts/out: pair tokens are third-party (WOKB, Backed Finance xStock
 * ERC4626 wrappers), so there is no artifact of ours to generate from.
 */
const ERC20_METADATA_ABI = [
  {
    type: "function",
    name: "symbol",
    inputs: [],
    outputs: [{ name: "", type: "string" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "decimals",
    inputs: [],
    outputs: [{ name: "", type: "uint8" }],
    stateMutability: "view",
  },
] as const;

interface PairMeta {
  symbol: string | null;
  decimals: number | null;
}

/** Process-lifetime memo on top of Ponder's own `cache: "immutable"` RPC cache
 *  — symbol and decimals cannot change, so one read per pair token is enough
 *  even across the thousands of launches that share the same 16 pairs. */
const pairMetaCache = new Map<string, PairMeta>();

/**
 * Read `symbol()`/`decimals()` off a pair token. Read on chain instead of using
 * a static 16-row map because the owner can enable a new LaunchConfig without
 * redeploying the indexer; the graduation table above has no on-chain source
 * and therefore has to stay hardcoded, but this does not.
 *
 * A revert (non-standard ERC20) yields nulls and is NOT cached, so a transient
 * RPC failure does not pin a token to "unknown" for the life of the process.
 */
async function readPairMeta(client: any, pairToken: string): Promise<PairMeta> {
  const key = lc(pairToken);
  const hit = pairMetaCache.get(key);
  if (hit) return hit;

  const read = async (functionName: "symbol" | "decimals") => {
    try {
      return await client.readContract({
        abi: ERC20_METADATA_ABI,
        address: key as `0x${string}`,
        functionName,
        // Immutable metadata — pin it outside the block cache so this is one
        // RPC round trip ever, not one per launch block.
        cache: "immutable",
        // An address with no code answers with empty data, which Ponder would
        // otherwise treat as a flaky RPC and retry nine times with exponential
        // backoff — a minute of stall per launch on a misconfigured pair. Fail
        // fast into the null path instead.
        retryEmptyResponse: false,
      });
    } catch {
      return null;
    }
  };

  const [symbol, decimals] = await Promise.all([read("symbol"), read("decimals")]);
  const meta: PairMeta = {
    symbol: typeof symbol === "string" ? symbol : null,
    decimals: decimals === null ? null : Number(decimals),
  };

  // Loud, once: every price/volume/reserve field the indexer writes is a raw
  // pool amount that downstream code divides by 1e18. See the note on
  // sqrtPriceToWeiPerToken for exactly what a non-18 pair would misreport.
  if (meta.decimals !== null && meta.decimals !== 18 && !warnedPairs.has(`d:${key}`)) {
    warnedPairs.add(`d:${key}`);
    console.warn(
      `[pair] ${meta.symbol ?? key} has ${meta.decimals} decimals, not 18 — ` +
        `every "wei"-named field for launches on this pair is scaled by ` +
        `1e${meta.decimals}, and consumers assuming 1e18 will misreport them`,
    );
  }

  if (meta.symbol !== null || meta.decimals !== null) pairMetaCache.set(key, meta);
  return meta;
}

// TODO(restore): confirm candle intervals. The GraphQL schema exposes a free-form
// `interval` string; this is the standard launchpad set. Each entry is
// [label, seconds].
const CANDLE_INTERVALS: [string, bigint][] = [
  ["1m", 60n],
  ["5m", 300n],
  ["15m", 900n],
  ["1h", 3600n],
  ["4h", 14400n],
  ["1d", 86400n],
];

const Q192 = 2n ** 192n;
const WAD = 10n ** 18n;

function bigMax(a: bigint, b: bigint): bigint {
  return a > b ? a : b;
}

function bigMin(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

function abs(n: bigint): bigint {
  return n < 0n ? -n : n;
}

/**
 * Convert a V3 pool sqrtPriceX96 into smallest-units-of-pair per whole (1e18)
 * meme token. TODO(restore): the original indexer's exact price scaling is
 * unverifiable; this is the standard Uniswap V3 conversion.
 *
 * DECIMALS ASSUMPTION — explicit, because the pair side is no longer always
 * WOKB. sqrtPriceX96 encodes a ratio of RAW amounts, so the arithmetic below is
 * decimals-agnostic: it returns raw pair units per 1e18 raw meme units, which
 * is right for any pair token. What assumes 18 is the *reading* of that number.
 * The `…Wei` names promise "divide by 1e18 for whole units", and that only
 * holds while the pair token has 18 decimals — as all 16 seeded pairs do (the
 * xStock ERC4626 wrappers and WOKB are all 18), enforced by the deploy table
 * and re-checked per pair token in readPairMeta().
 *
 * With a 6-decimals pair token the raw math would still be correct but every
 * `…Wei`/`…Eth` field would be denominated in 1e6, so:
 *   - lastPriceWeiPerToken / candle OHLC read 1e12× too small,
 *   - trade.ethAmount, candle.volumeEth and token.realEthReserves likewise,
 *   - and the graduation comparison would be off unless the bar were scaled by
 *     the same decimals — which graduationThreshold() already does, so that
 *     one part survives; the display path does not.
 * Fixing it properly means normalising here by 10**(18 - pairDecimals), which
 * is deliberately NOT done today: it would silently rescale every stored price
 * and there is no pair token that needs it.
 */
function sqrtPriceToWeiPerToken(sqrtPriceX96: bigint, tokenIsToken0: boolean): bigint {
  const priceX = sqrtPriceX96 * sqrtPriceX96; // token1 per token0, scaled by 2^192
  if (priceX === 0n) return 0n;
  if (tokenIsToken0) {
    // meme = token0, pair = token1 -> pair per token = price1/0
    return (priceX * WAD) / Q192;
  }
  // meme = token1, pair = token0 -> pair per token = price0/1 = 1 / price1/0
  return (Q192 * WAD) / priceX;
}

/**
 * Update the OHLCV candle buckets for a trade. `price` is pair-units-per-token,
 * `volumeEth`/`volumeTokens` accumulate the trade's amounts. Both price axes
 * are denominated in the pool's quote token — candles for two launches on
 * different pairs are not comparable without converting through the pair.
 */
async function updateCandles(
  db: any,
  tokenId: string,
  timestamp: bigint,
  price: bigint,
  volumeEth: bigint,
  volumeTokens: bigint,
  /**
   * Price before this trade, which becomes the candle's open when the trade is
   * the first in its bucket.
   *
   * Opening at the post-trade price instead made every bucket that holds a
   * single trade come out as open == high == low == close — a doji with no
   * body, which a candlestick chart can only draw as a one-pixel tick. Most
   * buckets here hold exactly one trade, so the whole chart rendered blank.
   */
  openPrice: bigint = price,
): Promise<void> {
  // Issued together rather than awaited one interval at a time. Six sequential
  // round trips per swap was the indexer's hot path: at 45 coins it burned more
  // than a core and fell ~20 blocks a minute behind a chain producing one block
  // a second. The six rows are independent — one per (token, interval, bucket) —
  // so nothing here contends.
  await Promise.all(
    CANDLE_INTERVALS.map(([label, seconds]) => {
      const bucketStart = timestamp - (timestamp % seconds);
      return db
        .insert(candle)
        .values({
          id: `${tokenId}-${label}-${bucketStart}`,
          tokenId,
          interval: label,
          bucketStart,
          open: openPrice,
          high: bigMax(openPrice, price),
          low: bigMin(openPrice, price),
          close: price,
          volumeEth,
          volumeTokens,
          tradeCount: 1,
        })
        .onConflictDoUpdate((row: any) => ({
          high: bigMax(row.high, price),
          low: bigMin(row.low, price),
          close: price,
          volumeEth: row.volumeEth + volumeEth,
          volumeTokens: row.volumeTokens + volumeTokens,
          tradeCount: row.tradeCount + 1,
        }));
    }),
  );
}

/** Apply an ERC20 Transfer to the holder table (single source of truth for
 *  balances — Trade/Swap handlers intentionally do NOT touch holders to avoid
 *  double counting). */
async function applyTransfer(
  db: any,
  tokenAddr: string,
  from: string,
  to: string,
  value: bigint,
  timestamp: bigint,
): Promise<void> {
  const tokenId = lc(tokenAddr);
  const fromAddr = lc(from);
  const toAddr = lc(to);

  if (fromAddr !== ZERO) {
    await db
      .insert(holder)
      .values({
        id: `${tokenId}-${fromAddr}`,
        tokenId,
        address: fromAddr,
        balance: -value,
        updatedAt: timestamp,
      })
      .onConflictDoUpdate((row: any) => ({
        balance: row.balance - value,
        updatedAt: timestamp,
      }));
  }

  if (toAddr !== ZERO) {
    await db
      .insert(holder)
      .values({
        id: `${tokenId}-${toAddr}`,
        tokenId,
        address: toAddr,
        balance: value,
        updatedAt: timestamp,
      })
      .onConflictDoUpdate((row: any) => ({
        balance: row.balance + value,
        updatedAt: timestamp,
      }));
  }
}

// -----------------------------------------------------------------------------
// EventBus — bonding-curve / V4 launch pipeline
// -----------------------------------------------------------------------------

// -----------------------------------------------------------------------------
// V3Factory — direct-to-DEX launches
// -----------------------------------------------------------------------------

on("V3Factory:TokenDeployed", async ({ event, context }) => {
  const id = lc(event.args.token);
  const pairToken = lc(event.args.pairToken);
  const meta = await readPairMeta(context.client, pairToken);
  await context.db
    .insert(token)
    .values({
      id,
      // TODO(restore): curve-launch tokens store the bonding-curve address here;
      // V3-direct launches have no curve, so the factory address is used as a
      // stand-in (the original value for V3 launches is unverifiable).
      curve: lc(event.log.address),
      creator: lc(event.args.deployer),
      feeRecipient: lc(event.args.deployer),
      name: event.args.name,
      symbol: event.args.symbol,
      metadataURI: event.args.metadataURI,
      imageURI: "", // see TODO(restore) in TokenCreated
      description: null,
      twitter: null,
      telegram: null,
      website: null,
      createdAt: event.block.timestamp,
      createdBlock: event.block.number,
      createdTx: event.transaction.hash,
      realEthReserves: 0n,
      realTokenReserves: 0n,
      creatorFeesPending: 0n,
      protocolFeesPending: 0n,
      creatorFeesLifetime: 0n,
      protocolFeesLifetime: 0n,
      burnedLifetime: 0n,
      lastTradeAt: null,
      tradeCount: 0,
      lastPriceWeiPerToken: null,
      // Direct DEX launches have no bonding curve.
      curveProgressBps: 0,
      graduated: false,
      graduatedAt: null,
      lpTokenId: null,
      poolId: null,
      launchType: "v3",
      pool: null,
      positionId: null,
      pairToken,
      pairTokenSymbol: meta.symbol,
      pairTokenDecimals: meta.decimals,
    })
    .onConflictDoNothing();
});

on("V3Factory:TokenLaunched", async ({ event, context }) => {
  const tokenId = lc(event.args.token);
  const poolAddr = lc(event.args.pool);
  const pairToken = lc(event.args.pairToken);
  // Uniswap V3 (and any v3-core fork) orders token0/token1 by numeric address value.
  const tokenIsToken0 = BigInt(tokenId) < BigInt(pairToken);

  // Re-read here as well as in TokenDeployed: the two events can be replayed
  // independently (different start blocks, a re-org that drops one), and every
  // launch path must leave the pair token's symbol/decimals on the row.
  const meta = await readPairMeta(context.client, pairToken);

  const existing = await context.db.find(token, { id: tokenId });
  if (existing) {
    await context.db.update(token, { id: tokenId }).set({
      pool: poolAddr,
      positionId: event.args.positionId,
      pairToken,
      pairTokenSymbol: meta.symbol,
      pairTokenDecimals: meta.decimals,
      // Seed the graduation reserves with the launch-time buy. That swap runs
      // inside the launch transaction, before this event makes the pool a known
      // child contract, so `V3Pool:Swap` never sees it — without this the pair
      // tokens it put into the pool would be missing from the running total.
      // `initialBuyAmount` is denominated in `pairToken` (native wei only when
      // the pool is quoted against wrapped native).
      realEthReserves: event.args.initialBuyAmount,
    });
  }

  await context.db
    .insert(pool)
    .values({
      id: poolAddr,
      tokenId,
      pairToken,
      tokenIsToken0,
    })
    .onConflictDoNothing();

  // Record the launch-time buy as a trade. It is a real swap, but it executes
  // in this same transaction — before the pool becomes a known child contract —
  // so `V3Pool:Swap` never fires for it. Without this the chart and the trades
  // feed open empty on a token that was in fact bought at launch.
  const buyEth = event.args.initialBuyAmount;
  const buyTokens = event.args.initialBuyTokens;
  if (buyEth > 0n && buyTokens > 0n) {
    // Price basis has to match `V3Pool:Swap`, which records the pool's spot
    // price. `initialBuyAmount / initialBuyTokens` is the *average execution*
    // price instead — it includes the pool fee, so it lands ~1% above spot and
    // made every token's first candle open high and immediately "drop" by the
    // fee. Read the pool's own price at this block instead.
    const [sqrtPriceX96] = await context.client.readContract({
      abi: UniswapV3PoolAbi,
      address: poolAddr as `0x${string}`,
      functionName: "slot0",
    });
    const priceWei = sqrtPriceToWeiPerToken(sqrtPriceX96, tokenIsToken0);

    await context.db
      .insert(trade)
      .values({
        id: `${event.transaction.hash}-launch`,
        tokenId,
        trader: lc(event.args.deployer),
        isBuy: true,
        ethAmount: buyEth,
        tokenAmount: buyTokens,
        feeWei: 0n,
        priceAfterWei: priceWei,
        timestamp: event.block.timestamp,
        blockNumber: event.block.number,
        txHash: event.transaction.hash,
      })
      .onConflictDoNothing();

    await context.db.update(token, { id: tokenId }).set((row: any) => ({
      lastPriceWeiPerToken: priceWei,
      lastTradeAt: event.block.timestamp,
      tradeCount: row.tradeCount + 1,
    }));

    await updateCandles(
      context.db,
      tokenId,
      event.block.timestamp,
      priceWei,
      buyEth,
      buyTokens,
    );
  }
});

// -----------------------------------------------------------------------------
// V3Pool — swaps on direct-launch pools
// -----------------------------------------------------------------------------

on("V3Pool:Swap", async ({ event, context }) => {
  const poolAddr = lc(event.log.address);
  const poolRow = await context.db.find(pool, { id: poolAddr });
  if (!poolRow) return; // pool not tracked (should not happen for indexed pools)

  const tokenId = poolRow.tokenId;
  const tokenIsToken0 = poolRow.tokenIsToken0;

  // Uniswap V3 Swap deltas are from the pool's perspective (positive = pool
  // received). The meme token leaving the pool (negative delta) is a buy.
  // `ethDelta`/`ethAmount` are the QUOTE-token leg — WOKB for a native launch,
  // wNVDAx & co. for a stock-quoted one. The names track the schema fields,
  // which cannot be renamed without breaking the frontend and dex-sync.
  const tokenDelta = tokenIsToken0 ? event.args.amount0 : event.args.amount1;
  const ethDelta = tokenIsToken0 ? event.args.amount1 : event.args.amount0;
  const isBuy = tokenDelta < 0n;
  const tokenAmount = abs(tokenDelta);
  const ethAmount = abs(ethDelta);
  const priceAfterWei = sqrtPriceToWeiPerToken(event.args.sqrtPriceX96, tokenIsToken0);

  await context.db.insert(trade).values({
    id: `${event.transaction.hash}-${event.log.logIndex}`,
    tokenId,
    // The account that signed the swap, not the address the output landed on.
    //
    // `event.args.recipient` is the output receiver, and it only coincides with
    // the trader on the simple path. A sell is a multicall — swap out to WOKB
    // with the router as recipient, then unwrapWETH9 to the seller — so the
    // pool sees the router receiving, and the trades table credited the sale to
    // the router's address. Buys looked correct throughout, which is why this
    // only ever showed up on the sell rows.
    trader: lc(event.transaction.from),
    isBuy,
    ethAmount,
    tokenAmount,
    // V3 LP fee is taken inside the pool and not emitted by Swap.
    feeWei: 0n,
    priceAfterWei,
    timestamp: event.block.timestamp,
    blockNumber: event.block.number,
    txHash: event.transaction.hash,
  });

  const existing = await context.db.find(token, { id: tokenId });
  if (existing) {
    // The bar is per pair token: a wNVDAx-quoted launch graduates at 45 wNVDAx,
    // a WOKB-quoted one at 110 OKB. Fall back to the pool row's pairToken if the
    // token row predates the field.
    const threshold = graduationThreshold(
      existing.pairToken ?? poolRow.pairToken,
      existing.pairTokenDecimals,
    );

    await context.db.update(token, { id: tokenId }).set((row: any) => {
      // Quote-token reserves held by the pool, which drive the graduation bar.
      // Only the bonding-curve pipeline used to maintain this field, so v3
      // launches sat at zero forever; track it from the swap deltas instead.
      // `ethDelta` is signed from the pool's perspective — a buy sends pair
      // tokens in, a sell takes them out — so accumulating it directly gives
      // the balance. Clamped at zero: the pool is seeded single-sided by the
      // launch, so early sells can push the running total negative.
      const reserves =
        row.realEthReserves + ethDelta > 0n
          ? row.realEthReserves + ethDelta
          : 0n;

      // Nothing ever flipped this for direct V3 launches, so the "Graduated"
      // filter stayed empty no matter how far past the threshold a coin ran.
      // Sticky once earned: a later sell can drop reserves back under the bar,
      // but the milestone is not taken away.
      const graduated = row.graduated || reserves >= threshold;

      return {
        lastPriceWeiPerToken: priceAfterWei,
        lastTradeAt: event.block.timestamp,
        tradeCount: row.tradeCount + 1,
        realEthReserves: reserves,
        graduated,
        graduatedAt:
          row.graduatedAt ?? (graduated ? event.block.timestamp : null),
        curveProgressBps: Number(
          reserves >= threshold ? 10_000n : (reserves * 10_000n) / threshold,
        ),
      };
    });
  }

  await updateCandles(
    context.db,
    tokenId,
    event.block.timestamp,
    priceAfterWei,
    ethAmount,
    tokenAmount,
    // Price standing before this swap, so a bucket opened by this trade shows
    // the move rather than collapsing into a bodyless doji.
    existing?.lastPriceWeiPerToken ?? priceAfterWei,
  );
});

// -----------------------------------------------------------------------------
// V3Locker — permanent LP locker for direct launches
// -----------------------------------------------------------------------------

on("V3Locker:Registered", async ({ event, context }) => {
  const tokenId = lc(event.args.meme);
  const existing = await context.db.find(token, { id: tokenId });
  if (existing) {
    await context.db.update(token, { id: tokenId }).set({
      feeRecipient: lc(event.args.creator),
      positionId: event.args.tokenId,
    });
  }
});

on("V3Locker:RewardRecipientChanged", async ({ event, context }) => {
  const tokenId = lc(event.args.meme);
  const existing = await context.db.find(token, { id: tokenId });
  if (existing) {
    await context.db.update(token, { id: tokenId }).set({
      feeRecipient: lc(event.args.newRecipient),
    });
  }
});

on("V3Locker:FeesCollected", async ({ event, context }) => {
  const tokenId = lc(event.args.meme);
  const a = event.args;
  // `totalPair`/`creatorPair` (renamed from totalEth/creatorEth when the locker
  // learned to pay non-native pairs) are denominated in the pool's quote token.
  // Note the locker emits `creatorPair` as the COMPUTED split, not proof of
  // delivery: a payout the creator's address rejects still reports here while
  // the value routes to the protocol, so this leg is an entitlement figure.
  const protocolEth = a.totalPair - a.creatorPair;
  // The coin side has no creator leg any more: their share is sent to the
  // locker's BURN_SINK, so what the protocol keeps is everything that was not
  // burned.
  const protocolMeme = a.totalMeme - a.burnedMeme;

  const existing = await context.db.find(token, { id: tokenId });
  const curveAddress = existing ? existing.curve : lc(event.log.address);
  const creatorRecipient = existing ? existing.feeRecipient : ZERO;

  // Creator leg.
  await context.db.insert(feeClaim).values({
    id: `${event.transaction.hash}-${event.log.logIndex}-0`,
    tokenId,
    curveAddress,
    recipient: creatorRecipient,
    isCreator: true,
    amount: a.creatorPair,
    // Zero by construction — the creator is paid in the quote token only. The
    // coins that would have been theirs are recorded on the burn row below.
    memeAmount: 0n,
    timestamp: event.block.timestamp,
    blockNumber: event.block.number,
    txHash: event.transaction.hash,
  });

  // Protocol leg.
  // TODO(restore): the protocol treasury address is not emitted by FeesCollected
  // (it lives in the locker's PROTOCOL_TREASURY immutable); recorded as zero.
  await context.db.insert(feeClaim).values({
    id: `${event.transaction.hash}-${event.log.logIndex}-1`,
    tokenId,
    curveAddress,
    recipient: ZERO,
    isCreator: false,
    amount: protocolEth,
    memeAmount: protocolMeme,
    timestamp: event.block.timestamp,
    blockNumber: event.block.number,
    txHash: event.transaction.hash,
  });

  if (existing) {
    await context.db.update(token, { id: tokenId }).set((row: any) => ({
      creatorFeesLifetime: row.creatorFeesLifetime + a.creatorPair,
      protocolFeesLifetime: row.protocolFeesLifetime + protocolEth,
      burnedLifetime: row.burnedLifetime + a.burnedMeme,
    }));
  }
});

// -----------------------------------------------------------------------------
// ERC20 clones — Transfer drives holder balances (authoritative)
// -----------------------------------------------------------------------------

on("V3Token:Transfer", async ({ event, context }) => {
  await applyTransfer(
    context.db,
    event.log.address,
    event.args.from,
    event.args.to,
    event.args.value,
    event.block.timestamp,
  );
});

// =============================================================================
//  Dividend coins — a bonding curve, then a Uniswap V2 pair.
//
//  These share every table with the V3-direct launches above, on purpose: a
//  coin is a coin to the site, and `launchType` is what tells the two apart
//  where it matters. The schema already carried `curve`, `curveProgressBps`
//  and `realTokenReserves` from the platform this one was forked from, where
//  they meant exactly what they mean again here.
// =============================================================================


on("TaxFactory:TokenLaunched", async ({ event, context }) => {
  const id = lc(event.args.token);
  const curveAddr = lc(event.args.curve);
  const pairToken = lc(event.args.pairToken);
  const meta = await readPairMeta(context.client, pairToken);

  // How many coins the curve is offering. Read once here rather than carried in
  // the event, because it is a launch-config value the event has no reason to
  // repeat — and progress is meaningless without it.
  const curveTokens = (await context.client.readContract({
    abi: xLaunchCurveAbi,
    address: event.args.curve,
    functionName: "CURVE_TOKENS",
  })) as bigint;

  // The factory's event carries addresses, not identity: a launch reports which
  // contracts were made, and the coin is where its own name lives. Read once,
  // here, rather than added to the event — an event exists to say what changed,
  // and the name never changes.
  const [name, symbol, metadataURI] = (await Promise.all([
    context.client.readContract({
      abi: xLaunchTaxTokenAbi,
      address: event.args.token,
      functionName: "name",
    }),
    context.client.readContract({
      abi: xLaunchTaxTokenAbi,
      address: event.args.token,
      functionName: "symbol",
    }),
    context.client.readContract({
      abi: xLaunchTaxTokenAbi,
      address: event.args.token,
      functionName: "metadataURI",
    }),
  ])) as [string, string, string];

  // The curve is this coin's venue until the pair opens, so it is recorded in
  // the same table pools are. That gives a trade on the curve the same one-step
  // lookup from venue to coin that a pool swap already has — and it survives a
  // restart, which an in-memory map would not.
  await context.db
    .insert(pool)
    .values({
      id: curveAddr,
      tokenId: id,
      pairToken,
      // Meaningless for a curve; the field is not read for one.
      tokenIsToken0: false,
    })
    .onConflictDoNothing();

  await context.db
    .insert(token)
    .values({
      id,
      curve: curveAddr,
      creator: lc(event.args.creator),
      feeRecipient: lc(event.args.creator),
      name,
      symbol,
      metadataURI,
      imageURI: "",
      description: null,
      twitter: null,
      telegram: null,
      website: null,
      createdAt: event.block.timestamp,
      createdBlock: event.block.number,
      createdTx: event.transaction.hash,
      // On a curve these mean: quote raised so far, and coins still for sale.
      realEthReserves: 0n,
      realTokenReserves: curveTokens,
      creatorFeesPending: 0n,
      protocolFeesPending: 0n,
      creatorFeesLifetime: 0n,
      protocolFeesLifetime: 0n,
      burnedLifetime: 0n,
      lastTradeAt: null,
      tradeCount: 0,
      lastPriceWeiPerToken: null,
      curveProgressBps: 0,
      graduated: false,
      graduatedAt: null,
      lpTokenId: null,
      poolId: null,
      launchType: "tax",
      pool: null,
      positionId: null,
      pairToken,
      pairTokenSymbol: meta.symbol,
      pairTokenDecimals: meta.decimals,
    })
    .onConflictDoNothing();

  /*
   * The creator's opening buy, which happened three logs ago.
   *
   * `launchToken` takes the creator's first buy in the same breath as the
   * launch, so by the time the coin has a row its first trade is already in
   * the past. Replaying it here — rather than leaving it dropped — is what
   * makes the trade list agree with the curve on a coin that is one second
   * old. Reserves, progress, price and the first candle all come from the
   * ordinary recorder, so the launch buy is a trade like any other.
   */
  const opening = buysAwaitingLaunch.get(event.transaction.hash);
  if (opening) {
    buysAwaitingLaunch.delete(event.transaction.hash);
    for (const buy of opening) {
      await recordCurveTrade(
        buy.event,
        context,
        true,
        buy.quoteAmount,
        buy.tokenAmount,
        buy.fee,
        buy.tax,
      );
    }
  }
});

/**
 * Curve buys that arrived before the coin they belong to existed.
 *
 * The factory buys for the creator INSIDE `launchToken`, so the curve's
 * `Bought` is emitted before the factory's `TokenLaunched` — log 110 against
 * log 113 in a real launch. Ponder hands events to handlers in log order, so
 * the creator's opening buy arrives while the coin still has no row to hang it
 * on, and the recorder below used to drop it on the floor. That is why a
 * freshly launched coin showed a curve already part-sold with "no trades yet"
 * printed underneath it.
 *
 * Holding the event costs nothing and loses nothing: both logs are in the SAME
 * transaction, so the wait is three log indices long and the launch handler
 * drains this the moment it has written the coin. Replaying the buy from the
 * held event rather than rebuilding it from `TokenLaunched`'s own numbers is
 * what keeps fee and tax exact — the factory's event carries neither, and
 * guessing them from the config would put the launch price a fraction off
 * every other trade on the chart.
 *
 * Keyed by transaction hash, emptied as it is drained. Nothing else can end up
 * in here: Ponder only delivers curve events for curves our factories made, so
 * a missing venue always means the launch is a few logs away.
 *
 * Held in memory rather than in a table, which costs one thing: a crash landing
 * in the gap between the two logs loses the held buy, because the checkpoint
 * that survives the crash is past it. That is the behaviour this replaces
 * rather than a new failure, it needs a crash inside a three-log window, and
 * re-indexing on a fresh schema recovers it — which is not worth a table and a
 * write on every launch.
 */
const buysAwaitingLaunch = new Map<
  string,
  { event: any; quoteAmount: bigint; tokenAmount: bigint; fee: bigint; tax: bigint }[]
>();

/**
 * A trade on the curve.
 *
 * `priceAfterWei` is the EXECUTION price — what this trade actually paid per
 * coin — rather than the curve's spot price afterwards. Spot would need a call
 * per event, and on a constant-product curve the two differ only by the trade's
 * own impact, which is exactly what a candle should be showing anyway.
 */
async function recordCurveTrade(
  event: any,
  context: any,
  isBuy: boolean,
  quoteAmount: bigint,
  tokenAmount: bigint,
  fee: bigint,
  tax: bigint,
) {
  const curveAddr = lc(event.log.address);
  const venue = await context.db.find(pool, { id: curveAddr });
  if (!venue) {
    // The coin is written later in this same transaction — see
    // buysAwaitingLaunch. Only a buy can land before its own launch; a sell
    // needs coins that nobody can hold yet.
    if (isBuy) {
      const held = buysAwaitingLaunch.get(event.transaction.hash) ?? [];
      held.push({ event, quoteAmount, tokenAmount, fee, tax });
      buysAwaitingLaunch.set(event.transaction.hash, held);
    }
    return;
  }
  const existing = await context.db.find(token, { id: venue.tokenId });
  if (!existing) return;

  /*
   * What the CURVE kept, which is not what the trader paid.
   *
   * The curve charges two things: the platform's fee and, since dividends
   * start before the pair exists, the coin's own tax. Only the remainder
   * reaches the reserve and moves the price. Counting the gross here inflated
   * both the raised total and every point on the chart — by the fee alone at
   * first, and by fee plus tax once the tax arrived.
   */
  const curveDelta = isBuy
    ? quoteAmount > fee + tax
      ? quoteAmount - fee - tax
      : 0n
    : quoteAmount + fee + tax;

  const priceAfterWei =
    tokenAmount > 0n ? (curveDelta * 10n ** 18n) / tokenAmount : 0n;

  await context.db.insert(trade).values({
    id: `${event.transaction.hash}-${event.log.logIndex}`,
    tokenId: existing.id,
    trader: lc(event.transaction.from),
    isBuy,
    ethAmount: quoteAmount,
    tokenAmount,
    feeWei: fee + tax,
    priceAfterWei,
    timestamp: event.block.timestamp,
    blockNumber: event.block.number,
    txHash: event.transaction.hash,
  });

  const wasLeft = BigInt(existing.realTokenReserves);
  const wasRaised = BigInt(existing.realEthReserves);
  const left = isBuy ? wasLeft - tokenAmount : wasLeft + tokenAmount;
  const raised = isBuy
    ? wasRaised + curveDelta
    : wasRaised > curveDelta
      ? wasRaised - curveDelta
      : 0n;

  // What the curve started with, recovered from the coin's own progress rather
  // than kept in memory: sold-so-far is derivable from the bps already stored,
  // and on the first trade the coin still holds the full offering.
  const offered =
    existing.curveProgressBps > 0
      ? (wasLeft * 10_000n) / BigInt(10_000 - existing.curveProgressBps)
      : wasLeft;
  const sold = offered > left ? offered - left : 0n;

  await context.db.update(token, { id: existing.id }).set({
    realTokenReserves: left,
    realEthReserves: raised,
    curveProgressBps: offered > 0n ? Number((sold * 10_000n) / offered) : 0,
    lastPriceWeiPerToken: priceAfterWei,
    lastTradeAt: event.block.timestamp,
    tradeCount: existing.tradeCount + 1,
  });

  await updateCandles(
    context.db,
    existing.id,
    event.block.timestamp,
    priceAfterWei,
    quoteAmount,
    tokenAmount,
    BigInt(existing.lastPriceWeiPerToken ?? priceAfterWei),
  );
}

on("TaxCurve:Bought", async ({ event, context }) => {
  await recordCurveTrade(
    event,
    context,
    true,
    event.args.quoteIn,
    event.args.tokensOut,
    event.args.fee,
    event.args.tax,
  );
});

on("TaxCurve:Sold", async ({ event, context }) => {
  await recordCurveTrade(
    event,
    context,
    false,
    event.args.quoteOut,
    event.args.tokensIn,
    event.args.fee,
    event.args.tax,
  );
});

/**
 * The curve sold out and the pair is open.
 *
 * Reported by the FACTORY rather than the curve, which is why this handler can
 * exist at all: a pair discovered from a curve's event would be a contract
 * found through a contract that was itself found through an event, and the
 * indexer cannot subscribe to that.
 */
on("TaxFactory:Graduated", async ({ event, context }) => {
  const tokenId = lc(event.args.token);
  const pairAddr = lc(event.args.pair);
  const existing = await context.db.find(token, { id: tokenId });
  if (!existing) return;

  await context.db.insert(pool).values({
    id: pairAddr,
    tokenId,
    pairToken: existing.pairToken ?? "",
    // Uniswap V2 sorts token0/token1 by numeric address, same as V3.
    tokenIsToken0: BigInt(tokenId) < BigInt(existing.pairToken ?? "0x0"),
  }).onConflictDoNothing();

  await context.db.update(token, { id: tokenId }).set({
    graduated: true,
    graduatedAt: event.block.timestamp,
    pool: pairAddr,
    curveProgressBps: 10_000,
    realTokenReserves: 0n,
  });
});

/**
 * A trade in a graduated coin's pair.
 *
 * V2 reports a swap as four amounts rather than V3's signed deltas, so which
 * way the trade went is read from which side had an input, not from a sign.
 */
on("TaxPair:Swap", async ({ event, context }) => {
  const pairAddr = lc(event.log.address);
  const poolRow = await context.db.find(pool, { id: pairAddr });
  if (!poolRow) return;

  const t0 = poolRow.tokenIsToken0;
  const tokenIn = t0 ? event.args.amount0In : event.args.amount1In;
  const tokenOut = t0 ? event.args.amount0Out : event.args.amount1Out;
  const quoteIn = t0 ? event.args.amount1In : event.args.amount0In;
  const quoteOut = t0 ? event.args.amount1Out : event.args.amount0Out;

  const isBuy = tokenOut > 0n;
  const tokenAmount = isBuy ? tokenOut : tokenIn;
  const quoteAmount = isBuy ? quoteIn : quoteOut;
  if (tokenAmount === 0n) return;

  const priceAfterWei = (quoteAmount * 10n ** 18n) / tokenAmount;

  await context.db.insert(trade).values({
    id: `${event.transaction.hash}-${event.log.logIndex}`,
    tokenId: poolRow.tokenId,
    trader: lc(event.transaction.from),
    isBuy,
    ethAmount: quoteAmount,
    tokenAmount,
    feeWei: 0n,
    priceAfterWei,
    timestamp: event.block.timestamp,
    blockNumber: event.block.number,
    txHash: event.transaction.hash,
  });

  const existing = await context.db.find(token, { id: poolRow.tokenId });
  if (existing) {
    await context.db.update(token, { id: poolRow.tokenId }).set({
      lastPriceWeiPerToken: priceAfterWei,
      lastTradeAt: event.block.timestamp,
      tradeCount: existing.tradeCount + 1,
    });
  }

  await updateCandles(
    context.db,
    poolRow.tokenId,
    event.block.timestamp,
    priceAfterWei,
    quoteAmount,
    tokenAmount,
    BigInt(existing?.lastPriceWeiPerToken ?? priceAfterWei),
  );
});

/** Holder balances, same as the V3 coins. */
on("TaxToken:Transfer", async ({ event, context }) => {
  await applyTransfer(
    context.db,
    event.log.address,
    event.args.from,
    event.args.to,
    event.args.value,
    event.block.timestamp,
  );
});
