// Shapes of the backend's answers (api/src/views.ts, routes.ts). Times are unix seconds. Money is in OKB, whatever the
// coin's pair, so figures add up and compare; a `*_native` twin holds the same amount in the pair's own token.

export interface Profile {
  address: string;
  name: string;
  avatar: string;
  banner: string;
  bio: string;
  /** The wallet's quantum key, when it bound one (lib/pq): the fingerprint of its ML-DSA-65 public key. */
  pq?: string | null;
}

/** What a coin trades against. */
export interface PairFields {
  quote: string;
  quote_symbol: string;
  quote_ticker: string;
  quote_decimals: number;
  quote_logo: string;
}

/** "v3": launched straight into a Uniswap V3 pool. "tax": a dividend coin (a curve, then a Uniswap V2 pair). */
export type TokenKind = "v3" | "tax" | "curve";
/** Where it trades right now. */
export type Venue = "v3" | "v2" | "curve";

/** A dividend coin's rates, fixed at launch, in basis points. The last three split the tax and add up to 10000. */
export interface TokenTax {
  buy_bps: number;
  sell_bps: number;
  dividend_bps: number;
  creator_bps: number;
  burn_bps: number;
  /** The curve's own trading fee, on top of the tax. */
  curve_fee_bps: number;
  distributor: string;
}

/** Whether a coin's launch carries post-quantum signatures: 0 none, 1 the launchpad's, 2 the launchpad's and the
 *  creator's own key. */
export type QuantumMark = 0 | 1 | 2;

export interface Token extends PairFields {
  address: string;
  kind: TokenKind;
  venue: Venue;
  creator: string;
  name: string;
  symbol: string;
  image: string;
  description: string;
  twitter: string;
  telegram: string;
  website: string;
  pool: string;
  curve: string;
  /** The LP position of a V3 coin and the locker that holds it. */
  position_id: string;
  locker: string;
  total_supply: number;
  curve_supply: number;
  /** What the pool or the curve has taken in, and what it counts as graduated at. */
  real_eth: number;
  real_token: number;
  raise_target: number;
  price: number;
  initial_price: number;
  graduated: boolean;
  graduated_at: number | null;
  created_at: number;
  created_block: number;
  tx_hash: string;
  last_trade_at: number;
  dex_eth: number | null;
  dex_token: number | null;
  /** What the creator gets of each trade, and of the pool's fee, in basis points. */
  creator_fee_bps: number;
  creator_share_bps: number;
  creator_fee_recipient: string;
  creator_fees: number;
  tax: TokenTax | null;
  hidden: boolean;
  /** Dividends paid in so far. */
  rewards_paid: number;
  burned: number;
  mcap: number;
  start_mcap: number;
  /** 0..100 on the way to graduation. */
  progress: number;
  price1h?: number;
  price24h?: number;
  change1h?: number;
  change24h?: number;
  volume?: number;
  volume1h?: number;
  volume24h?: number;
  trades?: number;
  trades24h?: number;
  holders?: number;
  price_native?: number;
  initial_price_native?: number;
  real_eth_native?: number;
  raise_target_native?: number;
  dex_eth_native?: number | null;
  mcap_native?: number;
  start_mcap_native?: number;
  creator_fees_native?: number;
  rewards_paid_native?: number;
  quantum?: QuantumMark;
  /** A Quantum Launch: the vault of the creator's key, which both signatures name for the creator's fees; else "". */
  vault?: string;
  /** Recent prices, when asked with spark=1. */
  spark?: number[];
}

/** A pair as /api/stats lists it. */
export interface StatsPair {
  address: string;
  symbol: string;
  /** Dollars per one, 0 while unknown. */
  usd: number;
  /** Dollars in the pool OKB reaches it through (null for OKB itself): how well it can be bought with OKB. */
  depth: number | null;
  /** Open for new coins, and for new dividend coins. */
  open: boolean;
  dividends: boolean;
}

export interface Trade extends Partial<PairFields> {
  id: number;
  token: string;
  trader: string;
  is_buy: number;
  eth: number;
  eth_native?: number;
  amount: number;
  price: number;
  price_native?: number;
  source: string;
  tx_hash: string;
  log_index: number;
  block: number;
  ts: number;
  fee: number;
  profile?: Profile | null;
  hidden?: boolean;
  // on /api/trades/recent and user trades
  kind?: TokenKind;
  name?: string;
  symbol?: string;
  image?: string;
}

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Position {
  balance: number;
  spent: number;
  received: number;
  value: number;
  unrealized: number;
  pnl: number;
  pnlPct: number;
  /** Percent of the supply. */
  share: number;
}

export interface HolderRow extends Position {
  address: string;
  /** Coins that came (or went, negative) by transfer rather than by trade. */
  moved: number;
  /** What this address is, when it isn't a person: "Uniswap pool", "bonding curve"... */
  label: string | null;
  contract: boolean;
  buys: number;
  sells: number;
  bought: number;
  sold: number;
  profile: Profile | null;
}

export type HolderFilter = "all" | "dev" | "profit" | "loss" | "following";
export interface HolderStats {
  counts: { all: number; dev: number; profit: number; loss: number };
  top10: number;
  rows: HolderRow[];
  at: number;
}

export interface Call {
  id: number;
  address: string;
  token?: string;
  text: string;
  price?: number;
  mcap: number;
  on_chart?: boolean;
  created_at: number;
  name?: string;
  symbol?: string;
  image?: string;
  graduated?: number;
  mcap_now?: number;
  profile: Profile | null;
  likes: number;
  dislikes: number;
  likes_hour: number;
  position: Position | null;
  hidden?: boolean;
}

/** A call made on another site: a pump.fun callout or a GMGN call-out (api/src/outside.ts). Amounts are in dollars. */
export interface OutsideCall {
  id: string;
  source: "pump" | "gmgn";
  token: string;
  name: string;
  avatar: string;
  x: string;
  /** The caller's X Layer wallet, when the source names it. */
  wallet: string;
  tag: "" | "kol" | "verified" | "group";
  text: string;
  /** The text in English, when it was written in another script. */
  en?: string;
  mcap: number;
  /** The best price since the call, over the price at it. */
  peak: number | null;
  likes: number | null;
  /** What the caller holds of the token now; null when their wallet is not known. */
  holding: number | null;
  ts: number;
  /** The caller added this later, under their own pump.fun callout. */
  more?: true;
  /** On the list over all tokens; mcap_now is in OKB like a token's. */
  symbol?: string;
  token_name?: string;
  image?: string;
  mcap_now?: number;
}
export interface OutsideCalls {
  sources: OutsideCall["source"][];
  calls: OutsideCall[];
}

export interface CallKing {
  rank: number;
  id: number;
  address: string;
  profile: Profile | null;
  token: string;
  symbol: string;
  name: string;
  image: string;
  graduated: number;
  text: string;
  created_at: number;
  mcap: number;
  peak_mcap: number;
  mcap_now: number;
  multiple: number;
}

export interface CallKings {
  day_start: number;
  calls_today: number;
  callers_today: number;
  kings: CallKing[];
}

export interface Trader {
  trader: string;
  volume: number;
  trades: number;
  buys: number;
  sells: number;
  holdings: number;
  pnl: number;
  profile: Profile | null;
}

export interface UserHolding {
  address: string;
  name: string;
  symbol: string;
  image: string;
  price: number;
  graduated: boolean;
  balance: number;
  hidden: boolean;
  value: number;
}

export interface UserPosition extends Partial<PairFields> {
  address: string;
  name: string;
  symbol: string;
  image: string;
  hidden: boolean;
  kind?: TokenKind;
  graduated: boolean;
  balance: number;
  value: number;
  value24h: number;
  price?: number;
  mcap: number;
  avgEntryMcap: number;
  bought: number;
  sold: number;
  spent: number;
  received: number;
  realized: number;
  unrealized: number;
  pnl: number;
  pnlPct: number;
  /** What the coins still held cost. */
  costRemaining: number;
  firstBuy: number;
  lastTrade: number;
  trades: number;
  open: boolean;
}

/** One coin's fees as its fee wallet sees them on the profile. */
export interface CreatorFeeRow extends PairFields {
  address: string;
  name: string;
  symbol: string;
  image: string;
  kind: TokenKind;
  creator: string;
  /** The creator's part of each trade, and the pool's whole fee, in basis points. */
  creator_fee_bps: number;
  pool_fee_bps: number;
  creator_fee_recipient: string;
  /** Whether the fees go to this wallet: it may have launched the coin and lost it to a community takeover. */
  mine: boolean;
  /** They go to the quantum vault of whoever launched it. */
  vault: boolean;
  position_id: string;
  locker: string;
  hidden: boolean;
  /** Paid out on their own as people trade (dividend coins): nothing to claim. */
  auto: boolean;
  earned: number;
  claimed: number;
  unclaimed: number;
  earned_native: number;
  claimed_native: number;
  unclaimed_native: number;
  claim_count: number;
  last_claim: number | null;
}

export interface UserStats {
  portfolioValue: number;
  change24h: number;
  realized: number;
  unrealized: number;
  bought: number;
  sold: number;
  trades: number;
  tokensTraded: number;
  /** Percent of the coins traded that are in profit; null before the first trade. */
  winRate: number | null;
  firstSeen: number | null;
}

export interface User {
  address: string;
  created: Token[];
  holdings: UserHolding[];
  trades: Trade[];
  positions: UserPosition[];
  stats: UserStats;
  best: UserPosition[];
  creatorFees: { tokens: CreatorFeeRow[]; claims: WalletClaim[]; claimCount: number; claimed: number };
}

/** One collection of a coin's fees: what the creator got, what was collected in all, the coins burned with it. */
export interface FeeClaim {
  tx_hash: string;
  ts: number;
  block: number;
  to: string;
  amount: number;
  total: number;
  amount_native: number;
  total_native: number;
  /** Null until the API has read it from the transaction. */
  burned: number | null;
}

/** One collection as a wallet got it, over all the coins it covered. */
export interface WalletClaim {
  tx_hash: string;
  ts: number;
  to: string;
  amount: number;
  /** In the pair's token, when every coin of it shares one pair. */
  amount_native: number | null;
  quote: string | null;
  quote_symbol: string | null;
  quote_decimals: number | null;
  tokens: number;
}

/** The creator's part of a coin's trading fees: /api/tokens/<address>/fee-claims. */
export interface FeeClaims extends PairFields {
  /** Paid out on their own as people trade (dividend coins): nothing to claim. */
  auto: boolean;
  earned: number;
  claimed: number;
  unclaimed: number;
  earned_native: number;
  claimed_native: number;
  unclaimed_native: number;
  /** Coins the next collection burns. */
  pending_burn: number;
  count: number;
  claims: FeeClaim[];
}

/** A dividend coin's payouts: /api/tokens/<address>/dividends. */
export interface Dividends extends PairFields {
  deposited: number;
  claimed: number;
  deposited_native: number;
  claimed_native: number;
  /** Wallets that earn dividends now, and the least a wallet has to hold to be one. */
  holders: number;
  floor: number;
}

/** Coins burned out of the supply by one collection of fees. */
export interface Burn {
  tx_hash: string;
  ts: number;
  amount: number;
}

/** A wallet's dividends from one coin. */
export interface WalletReward extends PairFields {
  token: string;
  name: string;
  symbol: string;
  image: string;
  distributor: string;
  claimable: number;
  claimable_native: number;
  received: number;
  received_native: number;
}

export interface Stats {
  tokens: number;
  tokens24h: number;
  graduated: number;
  dividendCoins: number;
  volume24h: number;
  trades24h: number;
  /** Of all time. */
  volume: number;
  trades: number;
  holders: number;
  /** Trading fees paid to creators, all trading fees collected, and dividends paid to holders. */
  creatorPaid: number;
  feesTotal: number;
  dividendsPaid: number;
  /** Launches that carry the launchpad's post-quantum signature. */
  quantumSigned?: number;
  okbUsd: number;
  pairs: StatsPair[];
  /** What a launch costs in OKB, for each kind of coin. */
  launchFee: number;
  taxLaunchFee: number;
  /** The creator's share of a new coin's trading fees, and the launchpad's cut of a new dividend coin's tax. */
  creatorShareBps: number;
  protocolFeeBps: number;
  chainId: number;
  headBlock: number;
  /** The time of that block: how fresh everything here is. */
  headAt: number;
  /** Sites whose calls on our tokens are shown: empty while there are no keys for them. */
  callSources?: OutsideCall["source"][];
  contracts: { factory: string; locker: string; taxFactory: string; router: string; lockers: string[] };
}

export type TokenSort = "trending" | "new" | "old" | "movers" | "mcap" | "volume" | "graduating" | "active";
export type TokenFilter = "all" | "climbing" | "graduated" | "dividend" | "stocks" | "quantum";
export type TraderWindow = "24h" | "7d" | "30d" | "all";
