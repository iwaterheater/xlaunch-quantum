// Where a token will live: both factories deploy with CREATE2, so the address follows from the creator, a salt the
// creator picks, and the token's fixed creation code. No environment here: api/src imports this file.
import { concatHex, encodeAbiParameters, keccak256, type Hex } from "viem";
import { CONTRACTS, INIT_CODE_HASH } from "../../config/contracts";

export type LaunchKind = "v3" | "tax";
export const DEPLOYER: Record<LaunchKind, Hex> = { v3: CONTRACTS.tokenDeployer, tax: CONTRACTS.taxDeployer };

/** The address (lowercase) `creator` gets by launching with `salt`. The factory mixes the sender into the salt, so
 *  nobody else can take it. */
export function tokenAddress(kind: LaunchKind, creator: string, salt: string): string {
  const own = keccak256(encodeAbiParameters([{ type: "address" }, { type: "bytes32" }], [creator as Hex, salt as Hex]));
  return `0x${keccak256(concatHex(["0xff", DEPLOYER[kind], own, INIT_CODE_HASH[kind]])).slice(26)}`;
}
