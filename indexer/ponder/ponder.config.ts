import { createConfig, factory } from "ponder";
import { getAbiItem } from "viem";

import { XLaunchV3FactoryAbi } from "./abis/XLaunchV3FactoryAbi";
import { XLaunchV3LockerAbi } from "./abis/XLaunchV3LockerAbi";
import { XLaunchV3TokenAbi } from "./abis/XLaunchV3TokenAbi";
import { UniswapV3PoolAbi } from "./abis/UniswapV3PoolAbi";
import { xLaunchTaxFactoryAbi } from "./abis/XLaunchTaxFactoryAbi";
import { xLaunchCurveAbi } from "./abis/XLaunchCurveAbi";
import { xLaunchTaxTokenAbi } from "./abis/XLaunchTaxTokenAbi";
import { UniswapV2PairAbi } from "./abis/UniswapV2PairAbi";

// =============================================================================
// XLaunch indexer — X Layer mainnet (chain id 196).
//
// The X Layer deployment is V3-only. Factory and locker addresses are supplied
// through environment variables after deployment.
// =============================================================================

// Use zero addresses before the first X Layer deployment.
const FACTORY_ADDRESS = (process.env.FACTORY_ADDRESS ??
  "0x0000000000000000000000000000000000000000") as `0x${string}`;
const LOCKER_ADDRESS = (process.env.LOCKER_ADDRESS ??
  "0x0000000000000000000000000000000000000000") as `0x${string}`;

/**
 * A second factory, deployed when coins stopped being EIP-1167 clones.
 *
 * Both are watched at once, and that is not a migration step to be removed
 * later — it is permanent. The fifty-one coins launched through the first
 * factory are real, traded, and held; if the indexer stopped reading it they
 * would vanish from the site while continuing to exist on chain, which is the
 * worst of both. Their events are byte-identical to the new factory's, so one
 * ABI decodes both and every downstream handler is unchanged.
 *
 * Unset until the second factory exists, in which case the list is just the
 * first one and nothing behaves differently.
 */
const FACTORY_V2_ADDRESS = process.env.FACTORY_V2_ADDRESS as
  | `0x${string}`
  | undefined;

/**
 * The dividend-coin factory. Unset until deployed, in which case every contract
 * derived from it simply has no addresses to watch and the indexer behaves as
 * though the product did not exist.
 */
const TAX_FACTORY_ADDRESS = (process.env.TAX_FACTORY_ADDRESS ??
  "0x0000000000000000000000000000000000000000") as `0x${string}`;
const TAX_START_BLOCK = Number(process.env.TAX_START_BLOCK ?? 0) || undefined;

/**
 * Any further factories, as a comma-separated list.
 *
 * Two named slots were enough while there were two. A staging stack that has to
 * show what production shows needs a third — production's factory, alongside
 * its own — and there is no reason the count should be fixed in the shape of
 * the configuration. Blank or unset adds nothing.
 *
 * The start blocks below are one number covering every factory, so this list
 * only ever needs the addresses; set FACTORY_START_BLOCK to the earliest of
 * them.
 */
function addressList(value: string | undefined): `0x${string}`[] {
  return (value ?? "")
    .split(",")
    .map((a) => a.trim())
    .filter((a) => /^0x[0-9a-fA-F]{40}$/.test(a)) as `0x${string}`[];
}

const EXTRA_FACTORY_ADDRESSES = addressList(process.env.EXTRA_FACTORY_ADDRESSES);
const EXTRA_LOCKER_ADDRESSES = addressList(process.env.EXTRA_LOCKER_ADDRESSES);

/**
 * The upgradeable factories and their locker, watched as contracts of their own
 * ("V3FactoryNew" and so on, see below) and not as further entries in the lists
 * above. A list has one start block, and X Layer's public nodes answer for 100
 * blocks at a time: from FACTORY_START_BLOCK that is over 120,000 requests per
 * event to look for contracts that did not exist yet. Their events are the same,
 * so src/index.ts runs the same handlers for them.
 *
 * All four or none. The addresses are proxies: replacing the code changes
 * nothing here.
 */
const NEW = {
  factory: process.env.UPGRADEABLE_POOL_FACTORY as `0x${string}`,
  locker: process.env.UPGRADEABLE_LOCKER as `0x${string}`,
  dividends: process.env.UPGRADEABLE_DIVIDEND_FACTORY as `0x${string}`,
  startBlock: Number(process.env.UPGRADEABLE_START_BLOCK || 0),
};
const NEW_ADDRESSES = [NEW.factory, NEW.locker, NEW.dividends];
const HAS_NEW = NEW_ADDRESSES.some(Boolean) || NEW.startBlock > 0;
if (
  HAS_NEW &&
  !(NEW.startBlock > 0 && NEW_ADDRESSES.every((a) => /^0x[0-9a-fA-F]{40}$/.test(a ?? "")))
) {
  throw new Error(
    "UPGRADEABLE_POOL_FACTORY, UPGRADEABLE_LOCKER, UPGRADEABLE_DIVIDEND_FACTORY and UPGRADEABLE_START_BLOCK go together",
  );
}

const FACTORY_ADDRESSES = [
  FACTORY_ADDRESS,
  ...(FACTORY_V2_ADDRESS ? [FACTORY_V2_ADDRESS] : []),
  ...EXTRA_FACTORY_ADDRESSES,
] as const;

/**
 * The second factory has a locker of its own — a locker is bound to exactly one
 * factory at construction, so a new factory always brings one.
 *
 * Both are watched for the same reason both factories are: the first locker
 * still holds fifty-one live LP positions and still emits FeesCollected every
 * time a creator claims. Watching only the newer one would make those claims
 * invisible while they carried on happening.
 */
const LOCKER_V2_ADDRESS = process.env.LOCKER_V2_ADDRESS as
  | `0x${string}`
  | undefined;

const LOCKER_ADDRESSES = [
  LOCKER_ADDRESS,
  ...(LOCKER_V2_ADDRESS ? [LOCKER_V2_ADDRESS] : []),
  ...EXTRA_LOCKER_ADDRESSES,
] as const;

// Start blocks should be set to the deployment block after broadcasting.
// One number covers both factories: the earlier one. Scanning from there costs
// a little wasted work over the range where the second did not yet exist, and
// buys not having to reason about two independent cursors.
const FACTORY_START_BLOCK = Number(process.env.FACTORY_START_BLOCK ?? 0);
const LOCKER_START_BLOCK = Number(process.env.LOCKER_START_BLOCK ?? 0);

/** Comma-separated list of HTTP endpoints. */
const RPC_URLS = (process.env.PONDER_RPC_URL_196 ?? "https://rpc.xlayer.tech")
  .split(",")
  .map((u) => u.trim())
  .filter(Boolean);

/**
 * How many transports to open per endpoint.
 *
 * Realtime indexing issues one request per filter per block, and Ponder awaits
 * them per transport — so throughput is capped by round-trip latency times the
 * number of transports, never by the endpoint's own capacity. Measured on
 * Plasma (also a 1 s chain): with a single transport against a 60 ms endpoint
 * the indexer managed 0 blocks in 90 s while the chain produced 90, losing
 * ~35 blocks a minute and drifting permanently out of date, all while using
 * 23 % of one core with zero RPC errors. Listing the same URL four times fixed
 * it outright: 90 blocks in 90 s, lag pinned at zero.
 *
 * So the usual advice — "add more endpoints" — is really "open more
 * connections". A second provider helps only because it is a second socket.
 * Raise this before paying for one — but re-measure on X Layer first: same 1 s
 * blocks, and the official RPCs are limited to 100 req/s per IP, which caps
 * how far this multiplier can usefully go.
 */
const RPC_CONNECTIONS = Math.max(
  1,
  Number(process.env.PONDER_RPC_CONNECTIONS ?? 4),
);

const RPC_POOL = RPC_URLS.flatMap((u) =>
  Array.from({ length: RPC_CONNECTIONS }, () => u),
);

/**
 * WebSocket endpoint — off by default, deliberately.
 *
 * Subscribing to heads sounds strictly better than polling for them, and it did
 * speed up historical sync. But realtime got far worse (measured on Plasma,
 * also a 1 s chain): with the socket on, the indexer managed 24 blocks in 120 s
 * against a chain producing 121, burning over a core while indexing zero
 * trades. Five seconds to handle an empty block is not the cost of decoding
 * anything — it is the cost of handling heads one at a time instead of in
 * ranges, which is exactly what a head subscription encourages. Once behind, it
 * could never catch up.
 *
 * Set PONDER_WS_URL_196 to re-enable and measure again on X Layer before
 * trusting it.
 */
const WS_URL = process.env.PONDER_WS_URL_196;

/** The upgradeable stack, see NEW above. */
const newContracts = {
  TaxFactoryNew: {
    chain: "xlayer",
    abi: xLaunchTaxFactoryAbi,
    address: NEW.dividends,
    startBlock: NEW.startBlock,
  },
  TaxCurveNew: {
    chain: "xlayer",
    abi: xLaunchCurveAbi,
    address: factory({
      address: NEW.dividends,
      event: getAbiItem({ abi: xLaunchTaxFactoryAbi, name: "TokenLaunched" }),
      parameter: "curve",
    }),
    startBlock: NEW.startBlock,
  },
  TaxTokenNew: {
    chain: "xlayer",
    abi: xLaunchTaxTokenAbi,
    address: factory({
      address: NEW.dividends,
      event: getAbiItem({ abi: xLaunchTaxFactoryAbi, name: "TokenLaunched" }),
      parameter: "token",
    }),
    startBlock: NEW.startBlock,
  },
  TaxPairNew: {
    chain: "xlayer",
    abi: UniswapV2PairAbi,
    address: factory({
      address: NEW.dividends,
      event: getAbiItem({ abi: xLaunchTaxFactoryAbi, name: "Graduated" }),
      parameter: "pair",
    }),
    startBlock: NEW.startBlock,
  },
  V3FactoryNew: {
    chain: "xlayer",
    abi: XLaunchV3FactoryAbi,
    address: NEW.factory,
    startBlock: NEW.startBlock,
  },
  V3LockerNew: {
    chain: "xlayer",
    abi: XLaunchV3LockerAbi,
    address: NEW.locker,
    startBlock: NEW.startBlock,
  },
  V3TokenNew: {
    chain: "xlayer",
    abi: XLaunchV3TokenAbi,
    address: factory({
      address: NEW.factory,
      event: getAbiItem({ abi: XLaunchV3FactoryAbi, name: "TokenDeployed" }),
      parameter: "token",
    }),
    startBlock: NEW.startBlock,
  },
  V3PoolNew: {
    chain: "xlayer",
    abi: UniswapV3PoolAbi,
    address: factory({
      address: NEW.factory,
      event: getAbiItem({ abi: XLaunchV3FactoryAbi, name: "TokenLaunched" }),
      parameter: "pool",
    }),
    startBlock: NEW.startBlock,
  },
} as const;

export default createConfig({
  chains: {
    xlayer: {
      id: 196,
      rpc: RPC_POOL.length > 1 ? RPC_POOL : RPC_POOL[0],
      ...(WS_URL ? { ws: WS_URL } : {}),
    },
  },
  contracts: {
    /**
     * The dividend-coin factory. A separate product from the V3 stack below:
     * these coins keep a slice of every trade, so they cannot live in a V3 pool
     * and reach a V2 pair through a bonding curve instead.
     *
     * Everything about them is discoverable from this one address. That is not
     * an accident — the curve reports its graduation back to the factory
     * precisely so the pair's address appears in a factory event, one hop away,
     * rather than in an event of a contract that was itself discovered from an
     * event.
     */
    TaxFactory: {
      chain: "xlayer",
      abi: xLaunchTaxFactoryAbi,
      address: TAX_FACTORY_ADDRESS,
      startBlock: TAX_START_BLOCK,
    },
    /** One curve per coin — Bought / Sold / Graduated drive its market until
     *  the pair opens. */
    TaxCurve: {
      chain: "xlayer",
      abi: xLaunchCurveAbi,
      address: factory({
        address: TAX_FACTORY_ADDRESS,
        event: getAbiItem({ abi: xLaunchTaxFactoryAbi, name: "TokenLaunched" }),
        parameter: "curve",
      }),
      startBlock: TAX_START_BLOCK,
    },
    /** The coins themselves — Transfer drives holders, TaxCollected and
     *  FundsSplit drive what the dividend panel shows. */
    TaxToken: {
      chain: "xlayer",
      abi: xLaunchTaxTokenAbi,
      address: factory({
        address: TAX_FACTORY_ADDRESS,
        event: getAbiItem({ abi: xLaunchTaxFactoryAbi, name: "TokenLaunched" }),
        parameter: "token",
      }),
      startBlock: TAX_START_BLOCK,
    },
    /** The V2 pair a graduated coin trades in. Sourced from the FACTORY's
     *  Graduated event rather than the curve's, which is the whole reason that
     *  event exists here at all. */
    TaxPair: {
      chain: "xlayer",
      abi: UniswapV2PairAbi,
      address: factory({
        address: TAX_FACTORY_ADDRESS,
        event: getAbiItem({ abi: xLaunchTaxFactoryAbi, name: "Graduated" }),
        parameter: "pair",
      }),
      startBlock: TAX_START_BLOCK,
    },
    /** The launch factory: TokenDeployed / TokenLaunched. */
    V3Factory: {
      chain: "xlayer",
      abi: XLaunchV3FactoryAbi,
      address: FACTORY_ADDRESSES,
      startBlock: FACTORY_START_BLOCK,
    },
    /** Permanent LP locker for V3-direct launches:
     *  Registered / RewardRecipientChanged / FeesCollected. */
    V3Locker: {
      chain: "xlayer",
      abi: XLaunchV3LockerAbi,
      address: LOCKER_ADDRESSES,
      startBlock: LOCKER_START_BLOCK,
    },
    /** ERC20 clones launched through the V3-direct factory —
     *  Transfer events drive the holder table. */
    V3Token: {
      chain: "xlayer",
      abi: XLaunchV3TokenAbi,
      address: factory({
        address: FACTORY_ADDRESSES,
        event: getAbiItem({ abi: XLaunchV3FactoryAbi, name: "TokenDeployed" }),
        parameter: "token",
      }),
      startBlock: FACTORY_START_BLOCK,
    },
    /** The V3 pool each direct launch trades in — Swap events drive
     *  trades / candles / price for V3-direct launches. */
    V3Pool: {
      chain: "xlayer",
      abi: UniswapV3PoolAbi,
      address: factory({
        address: FACTORY_ADDRESSES,
        event: getAbiItem({ abi: XLaunchV3FactoryAbi, name: "TokenLaunched" }),
        parameter: "pool",
      }),
      startBlock: FACTORY_START_BLOCK,
    },
    ...((HAS_NEW ? newContracts : {}) as typeof newContracts),
  },
});
