// The deployed contracts on X Layer mainnet (chain 196): one list for the site and the API (api/src imports it), so it
// reads no environment. Every address was checked on chain on 2026-12-26 (code present, `factory()` / `launchFee()`
// answers). All of them are lowercase, as the indexer writes addresses.

export type Hex = `0x${string}`;

export const CHAIN_ID = 196;

type Launchers = { factory: Hex; locker: Hex; tokenDeployer: Hex; taxFactory: Hex; taxDeployer: Hex };

/** The contracts whose code the owner can replace after a wait, and which refuse a launch without our quantum signature
 *  (contracts/src/upgradeable). Deployed on 2026-12-27 from block 79621619; contracts/deployments/upgradeable.env is
 *  what the deploy printed. The site launches here, and the contracts of 2026-08 joined the earlier ones. With all six
 *  empty it would launch on those again. */
const UPGRADEABLE: Record<keyof Launchers | "upgrades", string> = {
  factory: "0xde016df17d0943dbaca477e05b3e93885146bbd3",
  locker: "0xc58dd05e7d1558fe02c713428cd83593b2754453",
  tokenDeployer: "0xeb61f92770b84ca5fc8c5800a71d61825c4a94d5",
  taxFactory: "0xfbe0491af7fcfd346d3220fc6eb3d5ad11a59781",
  taxDeployer: "0x8364aa91e0c87020f33a740292f11a0050e0c129",
  /** XLaunchUpgrades: owns the five, and is where a replacement waits. */
  upgrades: "0x97b8b87f97cccf07380dbc54f1e0147c4010808f",
};

/** The quantum contracts (contracts/src/quantum). Until their addresses are here the site leaves out what needs them: the
 *  vault, and the key registry on chain. The registry has to be the one the upgradeable factories were deployed with.
 *
 *  The vault factory is live since 2026-12-30 (block 79862997); `vaultCode` is what every vault runs, and part of its
 *  address. Before the site shows a vault's address, the key proves that it opens it (proveVault in lib/pq/vault.ts): a
 *  wrong address would lock the money for good. */
export const QUANTUM: { keys: Hex | ""; vaultFactory: Hex | ""; vaultCode: Hex | "" } = {
  keys: "0xe35171c92d11871fe791535feb7e3a9e4ddcfc36",
  vaultFactory: "0x5f774371847779910d3381e3080d7f3e0f7d235d",
  vaultCode: "0x749e99ef70f4aa74dfd9c08ef7d950950a22d3c7",
};

/** The contracts of 2026-08. Their code can't be changed. */
const FIXED: Launchers = {
  factory: "0xea84eeccf5c6c2a9bdf76fc29a956d9646cc230a",
  locker: "0x16ee293b3e789c97249952fc6fe7dfe7eb04aeb0",
  tokenDeployer: "0x8a129ca6c5c2c3157fe6bd0326e0fc308bdd860a",
  taxFactory: "0x7ad1301917e17e2a64b7a6c5b2d7d0f7f7c2f5a6",
  taxDeployer: "0x2c0623c39be7eca0663ddd65fb95eee0e6b47f42",
};

const filled = Object.values(UPGRADEABLE).filter(Boolean);
/** Whether launches go to the upgradeable factories, each with a permit signed by our quantum key. */
export const PERMITS: boolean = filled.length > 0;
// Half a list would send launches to the wrong place. vite.config.ts imports this file, so the build stops here too.
if (PERMITS && (filled.length !== 6 || ![...filled, QUANTUM.keys].every((a) => /^0x[0-9a-f]{40}$/i.test(a))))
  throw new Error("src/config/contracts.ts: UPGRADEABLE needs all six addresses, and QUANTUM.keys");
const lower = <T extends object>(x: T): T => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, String(v).toLowerCase()])) as T;
const NEW = lower(UPGRADEABLE) as Launchers & { upgrades: Hex };

/** Where a replacement of the factories' and the locker's code waits; "" while nothing can be replaced. */
export const UPGRADES: Hex | "" = PERMITS ? NEW.upgrades : "";

/** What the site launches with.
 *  - factory: launches coins straight into a Uniswap V3 pool; locker: holds their LP positions and pays the fees out;
 *    tokenDeployer: deploys them with CREATE2, so a coin's address follows from the creator and a salt;
 *  - taxFactory: launches dividend coins, a bonding curve and then a Uniswap V2 pair; taxDeployer: deploys those. */
const LAUNCHERS: Launchers = PERMITS ? { factory: NEW.factory, locker: NEW.locker, tokenDeployer: NEW.tokenDeployer, taxFactory: NEW.taxFactory, taxDeployer: NEW.taxDeployer } : FIXED;

export const CONTRACTS = {
  ...LAUNCHERS,
  /** Trades a curve against OKB, through the pair token. */
  curveRouter: "0xa7e1048b4ec0d806877c14397f9a20637a2fb498",

  uniFactory: "0x4b2ab38dbf28d31d467aa8993f6c2585981d6804",
  positions: "0x315e413a11ab0df498ef83873012430ca36638ae",
  /** Uniswap's SwapRouter02. */
  router: "0x4f0c28f5926afda16bf2506d5d9e57ea190f9bca",
  quoter: "0xd1b797d92d87b688193a2b976efc8d577d204343",
  multicall: "0xca11bde05977b3631167028862be2a173976ca11",

  wokb: "0xe538905cf8410324e03a5a23c1c177a474d59b2b",
  /** The stables OKB crosses on its way to a stock (routes.ts). */
  usdt0: "0x779ded0c9e1022225f8e0630b35a9b54be713736",
  usdg: "0x4ae46a509f6b1d9056937ba4500cb143933d2dc8",
  usdc: "0xb6ceceab302e2e4948951ee7843fc24e92933061",
} as const satisfies Record<string, Hex>;

/** The first V3 factory and its locker. The site launches nothing there any more (the contract itself still takes launches
 *  as of 2026-12-27), but its coins trade and its fees are still claimed. */
export const RETIRED = {
  factory: "0xf9775fa46e2aff6423703b3309cc2acf6e79fd4e",
  locker: "0xa5c6b1a1b76d3db979381faede0cdbd4e089e47b",
} as const satisfies Record<string, Hex>;

/** The contracts between the first and the ones in use, once those are the upgradeable ones. */
export const EARLIER: Launchers | null = PERMITS ? FIXED : null;

/** Every factory a coin of ours can come from, and every locker that holds LP positions: the ones in use first. */
export const V3_FACTORIES: readonly Hex[] = [CONTRACTS.factory, ...(EARLIER ? [EARLIER.factory] : []), RETIRED.factory];
export const TAX_FACTORIES: readonly Hex[] = [CONTRACTS.taxFactory, ...(EARLIER ? [EARLIER.taxFactory] : [])];
export const LOCKERS: readonly Hex[] = [CONTRACTS.locker, ...(EARLIER ? [EARLIER.locker] : []), RETIRED.locker];

/** Whether the locker's code can never change, so that nobody can ever take out what it holds. */
export const lockedForGood = (locker: string): boolean => locker === FIXED.locker || locker === RETIRED.locker;

/** Hashes of the coins' creation code, which the vanity search needs to predict an address. */
export const INIT_CODE_HASH = {
  // The upgradeable factory's coin is the same code under another name (XLaunchToken), and the name counts in the hash.
  v3: PERMITS ? "0x76f6967562ff6a013a0f00073343b83554529d63bd9f1fb300eef1145337bd29" : "0x4770114cd54622b5d722829c10b73837ed1122919c937cabe1419bcfc403eb0e",
  tax: "0xf0c549d7a4590dec0961b7c0cda3c7dfeb7750a0072f0247219b6245a073de26",
} as const satisfies Record<string, Hex>;

/** The ending the vanity search gives a coin's address: X Layer's chain id. */
export const VANITY_SUFFIX = "0196";

/** SwapRouter02's placeholder for itself, as a recipient inside a multicall. */
export const ROUTER_SELF: Hex = "0x0000000000000000000000000000000000000002";
export const ZERO: Hex = "0x0000000000000000000000000000000000000000";
export const DEAD: Hex = "0x000000000000000000000000000000000000dead";

/** Every coin has a supply of one billion, 18 decimals. */
export const SUPPLY = 1_000_000_000;
/** The fee of a V3 coin's pool, in Uniswap's units (1%) and in bps. */
export const V3_FEE = 10_000;
export const V3_FEE_BPS = 100;
export const V3_TICK_SPACING = 200;
