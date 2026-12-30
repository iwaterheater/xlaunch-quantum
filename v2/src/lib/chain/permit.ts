// The leave to launch that the upgradeable factories ask for (contracts/src/upgradeable/LaunchGate.sol): what our quantum
// key signs, worked out here exactly as the factories do it. No environment: api/src signs with it, the site sends it.
import { encodeAbiParameters, keccak256, parseAbi, parseAbiParameters, stringToHex, type Hex } from "viem";
import { CHAIN_ID, CONTRACTS } from "../../config/contracts";

/** What a launch carries: the key's fingerprint, the last second the permit is good for, the signature. */
export interface LaunchPermit {
  key: Hex;
  deadline: number;
  sig: Hex;
}

/** How long a permit lasts. It has to outlive the form's own reuse of it (10 minutes) and a slow confirmation. */
export const PERMIT_S = 60 * 60;

/** A dividend token: a holder needs this many tokens to earn, and its gathered tax is sold from this many on. */
export const MIN_DIVIDEND_BALANCE = 1_000n * 10n ** 18n;
export const SWAP_THRESHOLD = 100_000n * 10n ** 18n;

export interface PoolParams {
  name: string;
  symbol: string;
  metadataURI: string;
  rewardRecipient: Hex;
}
export interface DividendParams {
  name: string;
  symbol: string;
  metadataURI: string;
  buyTaxBps: number;
  sellTaxBps: number;
  dividendBps: number;
  creatorBps: number;
  burnBps: number;
  minDividendBalance: bigint;
  swapThreshold: bigint;
}
interface Launch {
  token: Hex;
  creator: Hex;
  pair: Hex;
  configId: bigint;
  deadline: number;
}

const hash = (s: string) => keccak256(stringToHex(s));
const POOL_TYPE = hash(
  "XLaunchPoolFactory.LaunchPermit(uint256 chainId,address factory,address token,address creator,address pairToken,uint256 configId,uint256 dexId,bytes32 nameHash,bytes32 symbolHash,bytes32 metadataURIHash,address rewardRecipient,uint256 deadline)",
);
const DIVIDEND_TYPE = hash("XLaunchDividendFactory.LaunchPermit(uint256 chainId,address factory,address token,address creator,address pairToken,uint256 configId,bytes32 paramsHash,uint256 deadline)");

/** The factory's `permitDigest` for an instant pool token (on the only DEX, 0). */
export const poolDigest = (l: Launch, p: PoolParams): Hex =>
  keccak256(
    encodeAbiParameters(
      parseAbiParameters("bytes32, uint256, address, address, address, address, uint256, uint256, bytes32, bytes32, bytes32, address, uint256"),
      [POOL_TYPE, BigInt(CHAIN_ID), CONTRACTS.factory, l.token, l.creator, l.pair, l.configId, 0n, hash(p.name), hash(p.symbol), hash(p.metadataURI), p.rewardRecipient, BigInt(l.deadline)],
    ),
  );

const params = parseAbiParameters([
  "Params p",
  "struct Params { string name; string symbol; string metadataURI; uint16 buyTaxBps; uint16 sellTaxBps; uint16 dividendBps; uint16 creatorBps; uint16 burnBps; uint256 minDividendBalance; uint256 swapThreshold; }",
]);
/** The dividend factory's `permitDigest`. */
export const dividendDigest = (l: Launch, p: DividendParams): Hex =>
  keccak256(
    encodeAbiParameters(parseAbiParameters("bytes32, uint256, address, address, address, address, uint256, bytes32, uint256"), [
      DIVIDEND_TYPE,
      BigInt(CHAIN_ID),
      CONTRACTS.taxFactory,
      l.token,
      l.creator,
      l.pair,
      l.configId,
      keccak256(encodeAbiParameters(params, [p])),
      BigInt(l.deadline),
    ]),
  );

/** `launchToken` of the upgradeable factories: as before, with the permit at the end. */
export const permitLaunchAbi = parseAbi([
  "struct Params { string name; string symbol; string metadataURI; address rewardRecipient; }",
  "struct Permit { bytes32 key; uint256 deadline; bytes sig; }",
  "function launchToken(Params p, uint256 configId, uint256 dexId, bytes32 userSalt, uint256 minTokensOut, uint256 initialBuyPairAmount, Permit permit) payable returns (address token, address pool, uint256 positionId)",
]);
export const permitTaxLaunchAbi = parseAbi([
  "struct Params { string name; string symbol; string metadataURI; uint16 buyTaxBps; uint16 sellTaxBps; uint16 dividendBps; uint16 creatorBps; uint16 burnBps; uint256 minDividendBalance; uint256 swapThreshold; }",
  "struct Permit { bytes32 key; uint256 deadline; bytes sig; }",
  "function launchToken(Params p, uint256 configId, bytes32 userSalt, uint256 initialBuy, uint256 minTokensOut, Permit permit) payable returns (address token, address curve)",
]);
