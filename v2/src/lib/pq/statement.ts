// The launch permit: the text the launchpad (and the creator, when they keep a quantum key) signs with ML-DSA-65 for
// every token. The site and the API build it word for word from the same facts, so anyone can rebuild it from the
// token's contract and its metadata and check the signature. No environment here: api/src imports this file.
//
// It names the token's own address. That address is known before the launch (it follows from the creator and a salt),
// and nobody else can deploy there, so a permit copied into another token's metadata checks against nothing.
import { concatHex, keccak256, type Hex } from "viem";
import { CHAIN_ID, QUANTUM } from "../../config/contracts";

export const PQ_ALG = "ML-DSA-65";
/** Sizes in bytes (FIPS 204, parameter set ML-DSA-65). */
export const PQ_KEY_BYTES = 1952;
export const PQ_SIG_BYTES = 3309;
export const PQ_SEED_BYTES = 32;
/** X Layer's own verifier for these signatures: key, signature and message in, 1 or 0 out. */
export const PQ_PRECOMPILE: Hex = "0x786c617965720000000000000000000000000100";

/** What a launch says about its token, all of it fixed at launch. */
export interface PermitFacts {
  token: string;
  creator: string;
  kind: "v3" | "tax";
  /** The pair token's address. */
  pair: string;
  name: string;
  symbol: string;
  /** "ipfs://<cid>", as the metadata has it. */
  image: string;
  description: string;
  twitter: string;
  telegram: string;
  website: string;
  /** Basis points; a dividend token only. */
  tax?: { buy: number; sell: number; dividend: number; creator: number; burn: number };
  /** Fingerprint of the creator's quantum key, when they sign too. */
  creatorKey?: string;
  /** A Quantum Launch: the vault of that key, which the creator's fees go to from the first trade. */
  vault?: string;
  /** Unix seconds. */
  issued: number;
}

/** A signature as the metadata carries it: base64, with the public key it checks against. */
export interface QuantumSignature {
  key: string;
  sig: string;
}

/** The "quantum" part of a token's metadata. */
export interface QuantumBlock {
  v: 1;
  alg: typeof PQ_ALG;
  issued: number;
  platform: QuantumSignature;
  creator?: QuantumSignature;
  /** The creator's vault, in a Quantum Launch: a line of the text both signatures cover. */
  vault?: string;
}

/** The text both signatures cover. Free text goes in as JSON strings, so a line break inside a description can't pass
 *  for a line of the permit. */
export function permitText(f: PermitFacts): string {
  const q = JSON.stringify;
  return [
    "XLaunch launch permit v1",
    `chain: ${CHAIN_ID}`,
    `token: ${f.token.toLowerCase()}`,
    `creator: ${f.creator.toLowerCase()}`,
    `type: ${f.kind === "tax" ? "dividend" : "pool"}`,
    `pair: ${f.pair.toLowerCase()}`,
    `name: ${q(f.name)}`,
    `ticker: ${q(f.symbol)}`,
    `image: ${q(f.image)}`,
    `description: ${q(f.description)}`,
    `x: ${q(f.twitter)}`,
    `telegram: ${q(f.telegram)}`,
    `website: ${q(f.website)}`,
    ...(f.kind === "tax" && f.tax
      ? [`buy tax bps: ${f.tax.buy}`, `sell tax bps: ${f.tax.sell}`, `split bps: holders ${f.tax.dividend}, creator ${f.tax.creator}, burn ${f.tax.burn}`]
      : []),
    `creator key: ${f.creatorKey ? f.creatorKey.toLowerCase() : "none"}`,
    // only in a Quantum Launch: every other permit reads as it always did
    ...(f.vault ? [`creator fees to vault: ${f.vault.toLowerCase()}`] : []),
    `issued: ${new Date(f.issued * 1000).toISOString()}`,
  ].join("\n");
}

export const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

/** A public key's short name: the hash the contracts know it by. */
export const fingerprintOf = (publicKey: Uint8Array): Hex => keccak256(publicKey);

/** The vault made for a key: the factory's CREATE2 address of a minimal proxy (EIP-1167), with the fingerprint as salt.
 *  Lowercase. The same as the factory's own `vaultOf`, without asking anyone. */
export const vaultAddressOf = (fingerprint: Hex): Hex =>
  `0x${keccak256(
    concatHex(["0xff", QUANTUM.vaultFactory as Hex, fingerprint, keccak256(concatHex(["0x3d602d80600a3d3981f3363d3d373d3d3d363d73", QUANTUM.vaultCode as Hex, "0x5af43d82803e903d91602b57fd5bf3"]))]),
  ).slice(26)}`;

export function toBase64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
/** The bytes of a base64 text, or null when it isn't `size` bytes of it. */
export function fromBase64(s: unknown, size: number): Uint8Array | null {
  if (typeof s !== "string" || s.length !== Math.ceil(size / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) return null;
  const raw = atob(s);
  return raw.length === size ? Uint8Array.from(raw, (c) => c.charCodeAt(0)) : null;
}

/** The "quantum" part of a metadata JSON, or null when there is none this version can read. */
export function readBlock(meta: unknown): QuantumBlock | null {
  const b = (meta as { quantum?: Partial<QuantumBlock> } | null)?.quantum;
  if (!b || typeof b !== "object" || b.v !== 1 || b.alg !== PQ_ALG || !Number.isInteger(b.issued) || b.issued! < 1.7e9 || b.issued! > 1e11) return null;
  const ok = (x: unknown): x is QuantumSignature =>
    !!x && typeof x === "object" && !!fromBase64((x as QuantumSignature).key, PQ_KEY_BYTES) && !!fromBase64((x as QuantumSignature).sig, PQ_SIG_BYTES);
  if (!ok(b.platform) || (b.creator !== undefined && !ok(b.creator))) return null;
  // a vault goes with the key that opens it
  if (b.vault !== undefined && !(b.creator && typeof b.vault === "string" && /^0x[0-9a-f]{40}$/.test(b.vault))) return null;
  return { v: 1, alg: PQ_ALG, issued: b.issued!, platform: b.platform, ...(b.creator ? { creator: b.creator } : {}), ...(b.vault ? { vault: b.vault } : {}) };
}

/** The permit's facts a metadata JSON holds; the rest comes from the chain. */
export function metaFacts(meta: unknown): Pick<PermitFacts, "image" | "description" | "twitter" | "telegram" | "website"> {
  const m = (meta ?? {}) as Record<string, unknown>;
  const s = (k: string) => (typeof m[k] === "string" ? (m[k] as string) : "");
  return { image: s("image"), description: s("description"), twitter: s("twitter"), telegram: s("telegram"), website: s("website") };
}
