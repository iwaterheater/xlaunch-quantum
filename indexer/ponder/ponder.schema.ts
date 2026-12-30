import { index, onchainTable } from "ponder";

// =============================================================================
// Reconstructed from the deployed indexer's introspected GraphQL schema
// (indexer/indexer.schema.graphql). Every entity/field below maps 1:1 to the
// introspected SDL:
//   GraphQL String  -> t.text()
//   GraphQL BigInt  -> t.bigint()
//   GraphQL Int     -> t.integer()
//   GraphQL Boolean -> t.boolean()
//   `!` (non-null)  -> .notNull()
// Ponder derives the GraphQL type names (Token, Trade, ...) and query fields
// (token/tokens, ...) from these export names, so they must stay singular
// camelCase exactly as written.
// =============================================================================

/** One row per launched token — both bonding-curve ("curve") launches routed
 *  through the EventBus and direct V3 launches from the XLaunch V3 factory. */
export const token = onchainTable(
  "token",
  (t) => ({
    /** Token (ERC20 clone) address, lowercase. */
    id: t.text().primaryKey(),
    /** Bonding-curve contract address; for V3-direct launches the factory
     *  address. TODO(restore): original value for V3 launches is unverifiable. */
    curve: t.text().notNull(),
    creator: t.text().notNull(),
    /** Receiver of the creator fee share (rewardRecipient); defaults to the
     *  creator, updated by Locker.RewardRecipientChanged. */
    feeRecipient: t.text().notNull(),
    name: t.text().notNull(),
    symbol: t.text().notNull(),
    metadataURI: t.text().notNull(),
    imageURI: t.text().notNull(),
    description: t.text(),
    twitter: t.text(),
    telegram: t.text(),
    website: t.text(),
    createdAt: t.bigint().notNull(),
    createdBlock: t.bigint().notNull(),
    createdTx: t.text().notNull(),
    /** Reserves of the pool's QUOTE token, in that token's smallest unit.
     *  Named for the ETH-denominated original; a launch quoted against wNVDAx
     *  stores wNVDAx units here. Do not rename — the frontend and dex-sync
     *  query this field by name. Read it together with `pairToken`. */
    realEthReserves: t.bigint().notNull(),
    realTokenReserves: t.bigint().notNull(),
    creatorFeesPending: t.bigint().notNull(),
    protocolFeesPending: t.bigint().notNull(),
    creatorFeesLifetime: t.bigint().notNull(),
    protocolFeesLifetime: t.bigint().notNull(),
    /** Coins sent to the locker's burn sink by fee claims, all time. Removed
     *  from circulation — note totalSupply() is unchanged by this. */
    burnedLifetime: t.bigint().notNull(),
    lastTradeAt: t.bigint(),
    tradeCount: t.integer().notNull(),
    /** Spot price as quote-token smallest-units per 1e18 meme tokens. "Wei"
     *  here means "smallest unit of `pairToken`", not native wei. */
    lastPriceWeiPerToken: t.bigint(),
    curveProgressBps: t.integer().notNull(),
    graduated: t.boolean().notNull(),
    graduatedAt: t.bigint(),
    /** V4 LP position NFT id minted at graduation (curve launches). */
    lpTokenId: t.bigint(),
    /** V4 pool id (bytes32) assigned at graduation (curve launches). */
    poolId: t.text(),
    /** "curve" | "v3" — TODO(restore): exact original enum strings unknown. */
    launchType: t.text().notNull(),
    /** V3 pool address (V3-direct launches). */
    pool: t.text(),
    /** V3 position NFT id held by the locker (V3-direct launches). */
    positionId: t.bigint(),
    /** Pool quote token for V3-direct launches, lowercase. WOKB for a native
     *  launch, otherwise the ERC4626 wrapper of a tokenized stock (wNVDAx,
     *  wTSLAx, …). Every price/volume/reserve field on this row is denominated
     *  in THIS token, so a consumer that renders any of them must read this
     *  first. */
    pairToken: t.text(),
    /** `symbol()` of `pairToken`, read on chain once per pair token. Null only
     *  if the call reverted (a pair token that is not a standard ERC20). */
    pairTokenSymbol: t.text(),
    /** `decimals()` of `pairToken`. All 16 seeded pairs are 18; the field
     *  exists so the assumption is data rather than folklore, and so the
     *  graduation comparison can scale correctly if a non-18 pair is ever
     *  added. */
    pairTokenDecimals: t.integer(),
  }),
  (table) => ({
    creatorIdx: index().on(table.creator),
    createdAtIdx: index().on(table.createdAt),
    graduatedIdx: index().on(table.graduated),
  }),
);

export const trade = onchainTable(
  "trade",
  (t) => ({
    /** `${txHash}-${logIndex}` */
    id: t.text().primaryKey(),
    tokenId: t.text().notNull(),
    trader: t.text().notNull(),
    isBuy: t.boolean().notNull(),
    /** Quote-token leg of the swap, in the pool quote token's smallest unit —
     *  see `token.realEthReserves`. Not renamed: consumers query it by name. */
    ethAmount: t.bigint().notNull(),
    tokenAmount: t.bigint().notNull(),
    feeWei: t.bigint().notNull(),
    priceAfterWei: t.bigint().notNull(),
    timestamp: t.bigint().notNull(),
    blockNumber: t.bigint().notNull(),
    txHash: t.text().notNull(),
  }),
  (table) => ({
    tokenIdx: index().on(table.tokenId),
    traderIdx: index().on(table.trader),
    timestampIdx: index().on(table.timestamp),
  }),
);

export const holder = onchainTable(
  "holder",
  (t) => ({
    /** `${token}-${address}` */
    id: t.text().primaryKey(),
    tokenId: t.text().notNull(),
    address: t.text().notNull(),
    balance: t.bigint().notNull(),
    updatedAt: t.bigint().notNull(),
  }),
  (table) => ({
    tokenIdx: index().on(table.tokenId),
    addressIdx: index().on(table.address),
    balanceIdx: index().on(table.balance),
  }),
);

export const candle = onchainTable(
  "candle",
  (t) => ({
    /** `${token}-${interval}-${bucketStart}` */
    id: t.text().primaryKey(),
    tokenId: t.text().notNull(),
    /** "1m" | "5m" | "15m" | "1h" | "4h" | "1d" — TODO(restore): exact
     *  original interval set unknown; this is the standard set. */
    interval: t.text().notNull(),
    bucketStart: t.bigint().notNull(),
    open: t.bigint().notNull(),
    high: t.bigint().notNull(),
    low: t.bigint().notNull(),
    close: t.bigint().notNull(),
    /** Quote-token volume in the bucket, in the pool quote token's smallest
     *  unit — see `token.realEthReserves`. Candles for two tokens quoted
     *  against different pairs are NOT comparable on this axis. */
    volumeEth: t.bigint().notNull(),
    volumeTokens: t.bigint().notNull(),
    tradeCount: t.integer().notNull(),
  }),
  (table) => ({
    tokenIntervalIdx: index().on(table.tokenId, table.interval, table.bucketStart),
  }),
);

export const graduation = onchainTable("graduation", (t) => ({
  /** Token address (one graduation per token).
   *  TODO(restore): original id scheme unverifiable — could have been
   *  `${txHash}-${logIndex}`. */
  id: t.text().primaryKey(),
  curveAddress: t.text().notNull(),
  poolId: t.text().notNull(),
  lpTokenId: t.bigint().notNull(),
  /** Quote-token side of the seeded LP, in that token's smallest unit — see
   *  `token.realEthReserves`. Written only by the bonding-curve pipeline,
   *  which is native-quoted, so today this is always native wei. */
  ethInLP: t.bigint().notNull(),
  tokensInLP: t.bigint().notNull(),
  finalPriceWei: t.bigint().notNull(),
  timestamp: t.bigint().notNull(),
  blockNumber: t.bigint().notNull(),
}));

export const pool = onchainTable(
  "pool",
  (t) => ({
    /** V3 pool address (V3-direct launches) or V4 poolId bytes32 (graduated
     *  curve launches). */
    id: t.text().primaryKey(),
    tokenId: t.text().notNull(),
    pairToken: t.text().notNull(),
    tokenIsToken0: t.boolean().notNull(),
  }),
  (table) => ({
    tokenIdx: index().on(table.tokenId),
  }),
);

export const feeClaim = onchainTable(
  "feeClaim",
  (t) => ({
    /** `${txHash}-${logIndex}` (V3 locker collects append a suffix per split leg). */
    id: t.text().primaryKey(),
    tokenId: t.text().notNull(),
    curveAddress: t.text().notNull(),
    recipient: t.text().notNull(),
    isCreator: t.boolean().notNull(),
    /** Quote-token leg of the fee split, in the pool quote token's smallest
     *  unit — see `token.realEthReserves`. */
    amount: t.bigint().notNull(),
    memeAmount: t.bigint().notNull(),
    timestamp: t.bigint().notNull(),
    blockNumber: t.bigint().notNull(),
    txHash: t.text().notNull(),
  }),
  (table) => ({
    tokenIdx: index().on(table.tokenId),
    recipientIdx: index().on(table.recipient),
  }),
);
