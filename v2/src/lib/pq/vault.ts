import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { BaseError, decodeFunctionResult, encodeAbiParameters, encodeFunctionData, hexToBytes, keccak256, parseAbiParameters, toBytes, toHex, zeroHash, type Hex } from "viem";
import { CHAIN_ID, ZERO } from "@/config/contracts";
import { VAULT_FACTORY } from "@/config/quantum";
import { NATIVE_QUOTE, QUOTES } from "@/config/quotes";
import { useStats, useUser } from "@/lib/api";
import { distributorAbi, erc20Abi } from "@/lib/chain/abis";
import { normalizeAddress } from "@/lib/chain/address";
import { chain, chainTime, publicChain } from "@/lib/chain/client";
import { fromUnits } from "@/lib/chain/units";
import type { Tx } from "@/lib/chain/wallet";
import { quantumVaultAbi, quantumVaultFactoryAbi } from "./abi";
import { publicKeyOf, signWithKey } from "./keystore";
import { fingerprintOf, vaultAddressOf } from "./statement";

// The quantum vault: a small contract of its own for every quantum key, which moves what it holds only on that key's
// ML-DSA-65 signature. A deposit is an ordinary transfer to its address. Any wallet may carry a signed order to it and
// pay the gas; the wallet has no say in what the order does.

export interface Vault {
  address: Hex;
  /** Its contract exists. Until then the address already belongs to the key, but nothing should be sent there. */
  open: boolean;
  /** Fingerprint of the key it answers to. */
  key: Hex;
  nonce: bigint;
  /** Who may hand the vault to a new key, and how long that takes. */
  guardian: Hex | null;
  delaySeconds: number;
  /** A hand-over the guardian has started: the new key and when it may take the vault. */
  next: { key: Hex; at: number } | null;
}

const low = (h: Hex) => h.toLowerCase() as Hex;

async function read(address: Hex): Promise<Vault> {
  const v = { address, abi: quantumVaultAbi } as const;
  const c = chain();
  const [key, nonce, guardian, delay, nextKey, nextAt] = await Promise.all([
    c.readContract({ ...v, functionName: "keyHash" }),
    c.readContract({ ...v, functionName: "nonce" }),
    c.readContract({ ...v, functionName: "guardian" }),
    c.readContract({ ...v, functionName: "delay" }),
    c.readContract({ ...v, functionName: "nextKeyHash" }),
    c.readContract({ ...v, functionName: "nextKeyAt" }),
  ]);
  return {
    address: low(address),
    open: true,
    key: low(key),
    nonce,
    guardian: guardian === ZERO ? null : low(guardian),
    delaySeconds: Number(delay),
    next: nextKey === zeroHash ? null : { key: low(nextKey), at: Number(nextAt) },
  };
}

/** The vault that belongs to a key from the start. */
async function vaultOfKey(key: Hex): Promise<Vault> {
  const [address, open] = await chain().readContract({ address: VAULT_FACTORY!, abi: quantumVaultFactoryAbi, functionName: "vaultOf", args: [key] });
  return open ? read(address) : { address: low(address), open: false, key, nonce: 0n, guardian: null, delaySeconds: 0, next: null };
}
/** Any vault by its address; null when the factory didn't make it. */
export async function vaultAt(address: string): Promise<Vault | null> {
  const ours = await chain().readContract({ address: VAULT_FACTORY!, abi: quantumVaultFactoryAbi, functionName: "isVault", args: [address as Hex] });
  return ours ? read(address as Hex) : null;
}

/** A vault: the key's own, or the one at `address` when a hand-over gave the key another. */
export function useVault(key: Hex | undefined, address?: string) {
  return useQuery({
    queryKey: ["vault", address ?? key],
    queryFn: () => (address ? vaultAt(address) : vaultOfKey(key!)),
    enabled: !!VAULT_FACTORY && !!(address ?? key),
    refetchInterval: 20_000,
  });
}
export function useRefreshVault() {
  const qc = useQueryClient();
  return useCallback(() => {
    for (const k of ["vault", "assets", "user", "wallet-rewards"]) qc.invalidateQueries({ queryKey: [k] });
  }, [qc]);
}

// A vault a guardian handed over keeps its address, which follows its first key: this browser remembers it for the wallet.
const place = (wallet: string) => `xl-vault:${wallet.toLowerCase()}`;
export function rememberedVault(wallet: string): string | undefined {
  try {
    return normalizeAddress(localStorage.getItem(place(wallet))) || undefined;
  } catch {
    return undefined;
  }
}
export function rememberVault(wallet: string, vault: string | undefined) {
  if (vault) localStorage.setItem(place(wallet), vault);
  else localStorage.removeItem(place(wallet));
}

// ---------- signed orders ----------
export interface Call {
  to: Hex;
  value: bigint;
  data: Hex;
}
const EXECUTE = keccak256(toBytes("XLaunchQuantumVault.Execute(uint256 chainId,address vault,uint256 nonce,uint256 deadline,bytes32 callsHash)"));
const KEY_PROOF = keccak256(toBytes("XLaunchQuantumVault.KeyProof(uint256 chainId,address vault,bytes32 currentKeyHash,bytes32 newKeyHash)"));
const callsType = [{ type: "tuple[]", components: [{ type: "address", name: "to" }, { type: "uint256", name: "value" }, { type: "bytes", name: "data" }] }] as const;

/** What the key signs for an order: this chain, this vault, its place in the vault's order book, a time limit, and
 *  every call in full. */
export const orderDigest = (vault: Hex, calls: Call[], nonce: bigint, deadline: bigint): Hex =>
  keccak256(encodeAbiParameters(parseAbiParameters("bytes32, uint256, address, uint256, uint256, bytes32"), [EXECUTE, BigInt(CHAIN_ID), vault, nonce, deadline, keccak256(encodeAbiParameters(callsType, [calls]))]));

/** A signed order as a transaction any wallet can send. The key of `wallet` has to be open. An order to a vault that
 *  isn't open yet opens it first. */
export async function orderTx(wallet: string, seen: Vault, calls: Call[], minutes = 20): Promise<Tx> {
  // it may have been opened since the page looked, by an order sent a moment ago
  const vault = seen.open ? seen : await vaultOfKey(seen.key);
  const [nonce, now] = await Promise.all([vault.open ? chain().readContract({ address: vault.address, abi: quantumVaultAbi, functionName: "nonce" }) : 0n, chainTime()]);
  const deadline = BigInt(now + minutes * 60);
  const pk = toHex(publicKeyOf(wallet));
  const sig = toHex(await signWithKey(wallet, hexToBytes(orderDigest(vault.address, calls, nonce, deadline))));
  const args = [calls, deadline, pk, sig] as const;
  return vault.open
    ? { to: vault.address, data: encodeFunctionData({ abi: quantumVaultAbi, functionName: "execute", args }) }
    : { to: VAULT_FACTORY!, data: encodeFunctionData({ abi: quantumVaultFactoryAbi, functionName: "createAndExecute", args }) };
}

/** Why a vault can't be trusted with money. mismatch: the address isn't the key's, by the factory or by our own sum.
 *  moved: a guardian handed it to another key, or is about to. refused: the network doesn't take the key's signature. */
export class VaultError extends Error {
  constructor(readonly what: "mismatch" | "moved" | "refused") {
    super(what);
    this.name = "VaultError";
  }
}

/** Proves that the wallet's key opens its own vault, before anything is sent there, and gives its address. Free and
 *  without a transaction: the key signs an order that does nothing, and X Layer's node says what the contract would
 *  answer. The key has to be open. */
export async function proveVault(wallet: string): Promise<Vault> {
  const key = fingerprintOf(publicKeyOf(wallet));
  const vault = await vaultOfKey(key);
  if (vault.address !== vaultAddressOf(key)) throw new VaultError("mismatch");
  if (vault.key !== key || vault.next) throw new VaultError("moved");
  const tx = await orderTx(wallet, vault, []);
  let data: Hex | undefined;
  try {
    ({ data } = await publicChain().call({ account: wallet as Hex, to: tx.to as Hex, data: tx.data }));
  } catch (e) {
    // the contract's own no; anything else is a node that didn't answer
    if (e instanceof BaseError && /revert/i.test(e.message)) throw new VaultError("refused");
    throw e;
  }
  // an address without code answers with nothing, which is no yes
  if (!data || data === "0x") throw new VaultError("refused");
  if (!vault.open) {
    const [made] = decodeFunctionResult({ abi: quantumVaultFactoryAbi, functionName: "createAndExecute", data });
    if (low(made) !== vault.address) throw new VaultError("mismatch");
  }
  return vault;
}

const call = (to: string, data: Hex, value = 0n): Call => ({ to: to as Hex, value, data });
/** Moves an asset out of the vault. */
export const sendCall = (a: Pick<Asset, "token">, raw: bigint, to: string): Call =>
  a.token === "okb" ? call(to, "0x", raw) : call(a.token, encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to as Hex, raw] }));
export const claimCall = (distributor: string): Call => call(distributor, encodeFunctionData({ abi: distributorAbi, functionName: "claim" }));
export const guardianCall = (vault: Vault, guardian: string | null, days: number): Call =>
  call(vault.address, encodeFunctionData({ abi: quantumVaultAbi, functionName: "setGuardian", args: [(guardian ?? ZERO) as Hex, BigInt(guardian ? Math.round(days * 86400) : 0)] }));

/** A deposit from a wallet: an ordinary transfer. */
export const depositTx = (a: Pick<Asset, "token">, raw: bigint, vault: string): Tx => {
  const c = sendCall(a, raw, vault);
  return { to: c.to, data: c.data === "0x" ? undefined : c.data, value: c.value || undefined };
};

// ---------- the guardian ----------
export const startRecoveryTx = (vault: string, newKey: Hex): Tx => ({ to: vault, data: encodeFunctionData({ abi: quantumVaultAbi, functionName: "startRecovery", args: [newKey] }) });
export const cancelRecoveryTx = (vault: string): Tx => ({ to: vault, data: encodeFunctionData({ abi: quantumVaultAbi, functionName: "cancelRecovery" }) });
/** Takes a vault over with the new key, once the wait is over. */
export async function finishRecoveryTx(wallet: string, vault: Vault): Promise<Tx> {
  const pk = publicKeyOf(wallet);
  const digest = keccak256(encodeAbiParameters(parseAbiParameters("bytes32, uint256, address, bytes32, bytes32"), [KEY_PROOF, BigInt(CHAIN_ID), vault.address, vault.key, keccak256(pk)]));
  return { to: vault.address, data: encodeFunctionData({ abi: quantumVaultAbi, functionName: "finishRecovery", args: [toHex(pk), toHex(await signWithKey(wallet, hexToBytes(digest)))] }) };
}

// ---------- what an address holds ----------
export interface Asset {
  /** The token's address, or "okb". */
  token: string;
  symbol: string;
  name: string;
  image: string;
  decimals: number;
  raw: bigint;
  amount: number;
  /** In OKB; null when unknown. */
  value: number | null;
}

/** OKB, the pair tokens and our tokens an address holds, the most valuable first. */
export function useAssets(owner: string | undefined) {
  const { data: user } = useUser(owner);
  const { data: stats } = useStats();
  const held = user?.holdings.filter((h) => h.balance > 0) ?? [];
  const ids = held.map((h) => h.address).join();
  return useQuery({
    queryKey: ["assets", owner, ids, !!stats],
    enabled: !!owner && !!user,
    refetchInterval: 15_000,
    queryFn: async (): Promise<Asset[]> => {
      const c = chain();
      const list = [
        ...QUOTES.map((q) => ({ token: q.address as string, symbol: q === NATIVE_QUOTE ? "WOKB" : q.symbol, name: q === NATIVE_QUOTE ? "Wrapped OKB" : q.name, image: q.logo, decimals: q.decimals, price: price(q.address) })),
        ...held.map((h) => ({ token: h.address, symbol: h.symbol, name: h.name, image: h.image, decimals: 18, price: h.price ?? (h.balance ? h.value / h.balance : null) })),
      ];
      const [okb, ...raws] = await Promise.all([c.getBalance({ address: owner as Hex }), ...list.map((x) => c.readContract({ address: x.token as Hex, abi: erc20Abi, functionName: "balanceOf", args: [owner as Hex] }))]);
      const out: Asset[] = [
        { token: "okb", symbol: "OKB", name: "OKB", image: NATIVE_QUOTE.logo, decimals: 18, raw: okb, amount: fromUnits(okb), value: fromUnits(okb) },
        ...list.map(({ price: p, ...x }, i) => {
          const amount = fromUnits(raws[i], x.decimals);
          return { ...x, raw: raws[i], amount, value: p == null ? null : amount * p };
        }),
      ];
      return out.filter((x) => x.raw > 0n).sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
    },
  });
  /** A pair token's price in OKB. */
  function price(address: string): number | null {
    if (address === NATIVE_QUOTE.address) return 1;
    const usd = stats?.pairs.find((p) => p.address === address)?.usd;
    return usd && stats?.okbUsd ? usd / stats.okbUsd : null;
  }
}
