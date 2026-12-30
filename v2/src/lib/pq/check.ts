import { BaseError, ContractFunctionRevertedError, parseAbi, type Hex } from "viem";
import { CONTRACTS, PERMITS, RETIRED, TAX_FACTORIES, V3_FACTORIES } from "@/config/contracts";
import { KEY_REGISTRY, VAULT_FACTORY } from "@/config/quantum";
import { apiGet } from "@/lib/api";
import { lockerAbi } from "@/lib/chain/abis";
import { publicChain as chain } from "@/lib/chain/client";
import type { LaunchKind } from "@/lib/chain/launch";
import { quantumKeysAbi, quantumVaultFactoryAbi } from "./abi";
import { verify } from "./mldsa";
import { verifyOnChain } from "./precompile";
import { fingerprintOf, fromBase64, metaFacts, permitText, PQ_KEY_BYTES, PQ_SIG_BYTES, readBlock, type PermitFacts, type QuantumBlock, type QuantumSignature, vaultAddressOf } from "./statement";
import type { WalletKeys } from "./keys";

// Checks a token's launch signature from scratch, in this browser, without taking anyone's word for it:
//  1. the launchpad's own contract says it made the token (asked of X Layer's public node, not of our server);
//  2. the token's file is the one its contract names: the link is the file's hash;
//  3. the launch permit is written anew from what the contract and the file say, and the signature in the file has to
//     fit it (ML-DSA-65, computed here);
//  4. X Layer's built-in verifier is asked the same;
//  5. the key that signed is one of the launchpad's;
//  6. the creator's own key, when they signed too;
//  7. and in a Quantum Launch, that the creator's fees go to the vault of that key.

export type StepId = "factory" | "file" | "signature" | "network" | "key" | "creator" | "vault";
export const STEPS: readonly StepId[] = ["factory", "file", "signature", "network", "key", "creator", "vault"];

/** ok: holds. bad: does not. note: nothing wrong, but nothing proven either. */
export type StepState = "ok" | "bad" | "note";
export interface Step {
  state: StepState;
  /** What came out, for the page to put in words. */
  why: string;
  ms: number;
}

/** genuine: launched here and untouched. unsigned: launched here, without a signature. altered: the signature or the
 *  file does not fit the token. foreign: not one of our tokens. */
export type Verdict = "genuine" | "unsigned" | "altered" | "foreign";

export interface Check {
  token: string;
  steps: Partial<Record<StepId, Step>>;
  /** The step being worked on. */
  at?: StepId;
  kind?: LaunchKind;
  name?: string;
  symbol?: string;
  creator?: string;
  /** Where the contract says the file is; "" when the file is written into the contract itself. */
  uri?: string;
  /** The permit as it must have been signed. */
  text?: string;
  block?: QuantumBlock;
  platformKey?: Hex;
  creatorKey?: Hex;
  /** Where the creator's fees go now, once a Quantum Launch's vault was looked up. */
  feesTo?: string;
  /** When the launchpad started using the key that signed. */
  keySince?: number;
  verdict?: Verdict;
}

export interface QuantumInfo {
  alg: string;
  precompile: Hex;
  keys: { fingerprint: Hex; public_key: string; since: number; until: number | null }[];
  signed: number;
  creatorSigned: number;
  sample: { text: string; sig: string };
}

/** The check could not be finished: X Layer, the file or the list of our keys is out of reach. Says nothing about the
 *  token. */
export class CheckError extends Error {
  constructor(readonly what: "chain" | "file" | "keys") {
    super(what);
    this.name = "CheckError";
  }
}

const abi = parseAbi([
  "function isXLaunchToken(address token) view returns (bool)",
  "function metadataURI() view returns (string)",
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function buyTaxBps() view returns (uint16)",
  "function sellTaxBps() view returns (uint16)",
  "function dividendBps() view returns (uint16)",
  "function creatorBps() view returns (uint16)",
  "function burnBps() view returns (uint16)",
]);
const launchedV3 = parseAbi([
  "struct Launched { address deployer; address pool; address pairToken; uint256 positionId; uint256 launchConfigId; uint256 dexId; }",
  "function getLaunchedToken(address token) view returns (Launched)",
]);
const launchedTax = parseAbi([
  "struct Launched { address creator; address curve; address pairToken; address distributor; address pair; uint256 launchConfigId; }",
  "function getLaunchedToken(address token) view returns (Launched)",
]);

/** The SHA-256 a content id stands for, when it names the plain bytes ("bafkrei…"); null for the other kinds. */
export function cidHash(cid: string): Uint8Array | null {
  if (!/^b[a-z2-7]{58}$/.test(cid)) return null;
  const out: number[] = [];
  let bits = 0;
  let n = 0;
  for (const c of cid.slice(1)) {
    bits = (bits << 5) | "abcdefghijklmnopqrstuvwxyz234567".indexOf(c);
    n += 5;
    if (n >= 8) out.push((bits >> (n -= 8)) & 255);
    bits &= (1 << n) - 1;
  }
  // version 1, raw bytes, sha2-256, 32 bytes long
  return out[0] === 1 && out[1] === 0x55 && out[2] === 0x12 && out[3] === 32 && out.length === 36 ? Uint8Array.from(out.slice(4)) : null;
}
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/** The bytes a launch's link points at, and whether they are the ones it names. */
async function file(token: string, uri: string): Promise<{ text: string; state: StepState; why: string }> {
  if (uri.startsWith("data:")) {
    const comma = uri.indexOf(",");
    const body = uri.slice(comma + 1);
    const text = uri.slice(0, comma).includes(";base64") ? new TextDecoder().decode(Uint8Array.from(atob(body), (c) => c.charCodeAt(0))) : decodeURIComponent(body);
    return { text, state: "ok", why: "inline" };
  }
  const cid = /^ipfs:\/\/([A-Za-z0-9]+)$/.exec(uri)?.[1];
  if (!cid) return { text: "", state: "note", why: "link" };
  const want = cidHash(cid);
  const fits = async (b: Uint8Array) => !!want && same(new Uint8Array(await crypto.subtle.digest("SHA-256", b as BufferSource)), want);
  // Our copy first, because it is quick; it makes no difference who hands the file over, its hash has to match.
  const ours = await apiGet<{ text: string | null }>(`/api/tokens/${token}/metadata`)
    .then((r) => r.text)
    .catch(() => null);
  if (ours !== null && want && (await fits(new TextEncoder().encode(ours)))) return { text: ours, state: "ok", why: "hash" };
  const r = await fetch(`https://ipfs.filebase.io/ipfs/${cid}`, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!r?.ok) {
    if (ours !== null) return { text: ours, state: want ? "bad" : "note", why: want ? "mismatch" : "unhashed" };
    throw new CheckError("file");
  }
  const bytes = new Uint8Array(await r.arrayBuffer());
  const text = new TextDecoder().decode(bytes);
  return !want ? { text, state: "note", why: "unhashed" } : (await fits(bytes)) ? { text, state: "ok", why: "hash" } : { text, state: "bad", why: "mismatch" };
}

const bytesOf = (q: QuantumSignature) => ({ key: fromBase64(q.key, PQ_KEY_BYTES)!, sig: fromBase64(q.sig, PQ_SIG_BYTES)! });

/** Whether a key is one of the launchpad's: asked of the registry contract once there is one, of our server until then.
 *  `gated`: the token's factory checked our signature itself at launch, against the keys good at that moment. A key taken
 *  out of service since then takes nothing back from it. */
async function platformKey(f: Hex, gated: boolean): Promise<{ ok: boolean; since?: number }> {
  if (KEY_REGISTRY)
    try {
      const [k, head] = await Promise.all([chain().readContract({ address: KEY_REGISTRY, abi: quantumKeysAbi, functionName: "platformKeyByFingerprint", args: [f] }), chain().getBlock()]);
      // a key that none of ours vouched for counts only a week after it was put on the list, by the clock and by blocks
      return { ok: k.fingerprint.toLowerCase() === f && (gated || k.revokedBlock === 0n) && k.fromBlock <= head.number && k.fromTime <= head.timestamp };
    } catch (e) {
      // the registry's own "no such key"; anything else is a node that didn't answer
      if (e instanceof BaseError && e.walk((x) => x instanceof ContractFunctionRevertedError)) return { ok: false };
      throw e;
    }
  const { keys } = await apiGet<QuantumInfo>("/api/quantum");
  const k = keys.find((x) => x.fingerprint === f);
  return { ok: !!k, since: k?.since };
}

/** Checks a token; `report` gets the state after every step. */
export async function checkToken(address: string, report: (c: Check) => void): Promise<Check> {
  const token = address.toLowerCase() as Hex;
  const c: Check = { token, steps: {} };
  let t0 = 0;
  const begin = (at: StepId) => {
    t0 = performance.now();
    c.at = at;
    report({ ...c, steps: { ...c.steps } });
  };
  const end = (id: StepId, state: StepState, why: string) => {
    c.steps[id] = { state, why, ms: Math.max(1, Math.round(performance.now() - t0)) };
    c.at = undefined;
    report({ ...c, steps: { ...c.steps } });
  };
  const close = (verdict: Verdict) => {
    c.verdict = verdict;
    const out = { ...c, steps: { ...c.steps } };
    report(out);
    return out;
  };

  // 1. whose token it is
  begin("factory");
  const ask = <T,>(p: Promise<T>) =>
    p.catch(() => {
      throw new CheckError("chain");
    });
  const known = (factory: Hex) => chain().readContract({ address: factory, abi, functionName: "isXLaunchToken", args: [token] });
  const all = [...V3_FACTORIES, ...TAX_FACTORIES];
  const from = all[(await ask(Promise.all(all.map(known)))).indexOf(true)];
  const tax = TAX_FACTORIES.includes(from);
  if (!from) {
    end("factory", "bad", (await ask(chain().getCode({ address: token }))) ? "foreign" : "empty");
    return close("foreign");
  }
  c.kind = tax ? "tax" : "v3";
  const read = <N extends "metadataURI" | "name" | "symbol">(functionName: N) => chain().readContract({ address: token, abi, functionName }) as Promise<string>;
  const rate = (functionName: "buyTaxBps" | "sellTaxBps" | "dividendBps" | "creatorBps" | "burnBps") => chain().readContract({ address: token, abi, functionName });
  const [uri, name, symbol, launched, rates] = await ask(
    Promise.all([
      read("metadataURI"),
      read("name"),
      read("symbol"),
      tax
        ? chain().readContract({ address: from, abi: launchedTax, functionName: "getLaunchedToken", args: [token] }).then((x) => ({ creator: x.creator, pair: x.pairToken, position: 0n }))
        : chain()
            .readContract({ address: from, abi: launchedV3, functionName: "getLaunchedToken", args: [token] })
            .then((x) => ({ creator: x.deployer, pair: x.pairToken, position: x.positionId })),
      tax ? Promise.all([rate("buyTaxBps"), rate("sellTaxBps"), rate("dividendBps"), rate("creatorBps"), rate("burnBps")]) : undefined,
    ]),
  );
  Object.assign(c, { name, symbol, creator: launched.creator.toLowerCase(), uri: uri.startsWith("data:") ? "" : uri });
  end("factory", "ok", tax ? "tax" : from === RETIRED.factory ? "retired" : "v3");

  // 2. its file
  begin("file");
  const f = await file(token, uri);
  end("file", f.state, f.why);
  if (f.state === "bad") return close("altered");
  let meta: unknown = null;
  try {
    meta = JSON.parse(f.text);
  } catch {
    // no JSON: a launch made around the site; nothing in it can be a signature
  }
  const block = readBlock(meta);
  if (!block) {
    const some = !!meta && typeof meta === "object" && "quantum" in meta;
    begin("signature");
    end("signature", some ? "bad" : "note", some ? "unreadable" : "none");
    return close(some ? "altered" : "unsigned");
  }
  c.block = block;

  // 3. our signature on the permit, written anew
  begin("signature");
  const ours = bytesOf(block.platform);
  const own = block.creator && bytesOf(block.creator);
  c.platformKey = fingerprintOf(ours.key);
  c.creatorKey = own && fingerprintOf(own.key);
  const facts: PermitFacts = {
    token,
    creator: launched.creator,
    kind: c.kind,
    pair: launched.pair,
    name,
    symbol,
    ...metaFacts(meta),
    tax: rates && { buy: rates[0], sell: rates[1], dividend: rates[2], creator: rates[3], burn: rates[4] },
    creatorKey: c.creatorKey,
    vault: block.vault,
    issued: block.issued,
  };
  c.text = permitText(facts);
  const fits = await verify(ours.key, ours.sig, c.text);
  end("signature", fits ? "ok" : "bad", fits ? "fits" : "broken");

  // 4. X Layer's own verifier
  begin("network");
  try {
    const yes = await verifyOnChain(ours.key, ours.sig, c.text);
    end("network", yes ? "ok" : "bad", yes ? "fits" : "broken");
  } catch {
    end("network", "note", "silent");
  }
  if (!fits || c.steps.network?.state === "bad") return close("altered");

  // 5. whose key it is
  begin("key");
  const k = await platformKey(c.platformKey, PERMITS && (from === CONTRACTS.factory || from === CONTRACTS.taxFactory)).catch(() => null);
  // a signature by a key nobody could look up proves nothing
  if (!k) throw new CheckError("keys");
  c.keySince = k.since;
  end("key", k.ok ? "ok" : "bad", k.ok ? (KEY_REGISTRY ? "registry" : "listed") : "stranger");
  if (!k.ok) return close("altered");

  // 6. the creator's own
  begin("creator");
  // which key the creator's wallet had named by then
  const keys = await apiGet<WalletKeys>(`/api/quantum/keys/${c.creator}`).catch(() => null);
  const then = keys && [...(keys.key ? [{ ...keys.key, ended_at: null }] : []), ...keys.history].find((x) => x.bound_at <= block.issued && (x.ended_at === null || x.ended_at > block.issued));
  if (own && !(await verify(own.key, own.sig, c.text))) {
    end("creator", "bad", "broken");
    return close("altered");
  }
  if (!keys) end("creator", "note", "silent");
  else if (!own) end("creator", then ? "bad" : "note", then ? "missing" : "none");
  else if (!then) end("creator", "note", "unnamed");
  else end("creator", then.fingerprint === c.creatorKey ? "ok" : "bad", then.fingerprint === c.creatorKey ? "named" : "other");
  if (!block.vault || !c.creatorKey) return close("genuine");

  // 7. the vault: made for the creator's key, by our own sum and by the factory's, and still where the fees go
  begin("vault");
  const [of, to] = await ask(
    Promise.all([
      VAULT_FACTORY ? chain().readContract({ address: VAULT_FACTORY, abi: quantumVaultFactoryAbi, functionName: "vaultOf", args: [c.creatorKey] }) : undefined,
      from === CONTRACTS.factory ? chain().readContract({ address: CONTRACTS.locker, abi: lockerAbi, functionName: "rewardRecipient", args: [launched.position] }) : undefined,
    ]),
  );
  c.feesTo = to?.toLowerCase();
  if (block.vault !== vaultAddressOf(c.creatorKey) || block.vault !== of?.[0].toLowerCase()) end("vault", "bad", "stranger");
  else end("vault", c.feesTo === block.vault ? "ok" : "bad", c.feesTo === block.vault ? "fees" : "moved");
  return close("genuine");
}

