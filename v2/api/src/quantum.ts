// The launchpad's post-quantum signatures. Every launch gets a permit (src/lib/pq/statement.ts) signed with our
// ML-DSA-65 key and kept in the token's metadata; this module holds that key, signs, and checks what launched.
//
// It also holds the public halves of people's own quantum keys: which key a wallet named as its owner's, since when, and
// what that key has to agree to from then on.
//
// Losing our key (seed.ts) costs nothing but a new one for the next launches: every public key that ever signed stays
// listed here, so older permits still check. Losing the database too would leave them signed by a stranger.
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { hexToBytes, toHex, type Hex } from "viem";
import {
  fingerprintOf,
  fromBase64,
  metaFacts,
  permitText,
  PQ_ALG,
  PQ_KEY_BYTES,
  PQ_PRECOMPILE,
  PQ_SIG_BYTES,
  readBlock,
  toBase64,
  utf8,
  vaultAddressOf,
  type PermitFacts,
  type QuantumSignature,
} from "../../src/lib/pq/statement.ts";
import { signedMessage } from "../../src/lib/chain/message.ts";
import { takeNonce, verifyAction } from "./auth.ts";
import { cidOf, metadata } from "./ipfs.ts";
import { CONFIG } from "./config.ts";
import { all, get, run, tx } from "./db.ts";
import { LIMITS } from "./guard.ts";
import { addr, HttpError, route } from "./http.ts";
import { platformSeed } from "./seed.ts";
import { now, tokenByAddress } from "./views.ts";

const { publicKey, secretKey } = ml_dsa65.keygen(platformSeed());
export const FINGERPRINT = fingerprintOf(publicKey);
run("UPDATE pq_keys SET until = ? WHERE until IS NULL AND fingerprint != ?", now(), FINGERPRINT);
run("INSERT INTO pq_keys (fingerprint, public_key, since) VALUES (?, ?, ?) ON CONFLICT (fingerprint) DO UPDATE SET until = NULL", FINGERPRINT, toBase64(publicKey), now());

/** Our signature on a launch permit. */
export const signPermit = (f: PermitFacts): QuantumSignature => ({ key: toBase64(publicKey), sig: toBase64(ml_dsa65.sign(utf8(permitText(f)), secretKey)) });

/** Our signature on what a factory asks for (src/lib/chain/permit.ts). */
export const signDigest = (digest: Hex): Hex => toHex(ml_dsa65.sign(hexToBytes(digest), secretKey));

/** Whether `sig` (base64) is `key`'s (base64) signature on `text`. */
export function verifies(key: string, sig: string, text: string): boolean {
  const pk = fromBase64(key, PQ_KEY_BYTES);
  const s = fromBase64(sig, PQ_SIG_BYTES);
  try {
    return !!pk && !!s && ml_dsa65.verify(s, utf8(text), pk);
  } catch {
    return false;
  }
}

/** What the signatures in a launched token's metadata are worth, against what its contract says: 0 nothing, 1 the
 *  launchpad's holds, 2 the creator's own key signed too. `vault` is set for a Quantum Launch: both signed, and the text
 *  sends the creator's fees to the vault made for the creator's key. */
export function permitMark(token: string, meta: unknown): { mark: 0 | 1 | 2; vault: string } {
  const none = (mark: 0 | 1) => ({ mark, vault: "" });
  const t = tokenByAddress(token);
  const b = readBlock(meta);
  if (!t || !b) return none(0);
  const ours = fromBase64(b.platform.key, PQ_KEY_BYTES)!;
  if (!get("SELECT 1 FROM pq_keys WHERE fingerprint = ?", fingerprintOf(ours))) return none(0);
  const creatorKey = b.creator && fingerprintOf(fromBase64(b.creator.key, PQ_KEY_BYTES)!);
  const text = permitText({
    token: t.address,
    creator: t.creator,
    kind: t.kind,
    pair: t.quote,
    name: t.name,
    symbol: t.symbol,
    ...metaFacts(meta),
    tax: t.kind === "tax" ? { buy: t.buy_tax_bps, sell: t.sell_tax_bps, dividend: t.dividend_bps, creator: t.creator_bps, burn: t.burn_bps } : undefined,
    creatorKey,
    vault: b.vault,
    issued: b.issued,
  });
  if (!verifies(b.platform.key, b.platform.sig, text)) return none(0);
  if (!b.creator || !verifies(b.creator.key, b.creator.sig, text)) return none(1);
  return { mark: 2, vault: b.vault && t.kind === "v3" && b.vault === vaultAddressOf(creatorKey!) ? b.vault : "" };
}

// ---------------------------------------------------------------------------------------------- people's keys

// A wallet names a key with its own signature and the key's. From then on whoever holds the wallet alone can't change
// its profile, replace the key or launch as "signed by the creator": each needs the key too. A lost key can be let go
// by the wallet alone, after a week in which the key can say no.

const RELEASE_S = 7 * 86400;

interface UserKey {
  id: number;
  address: string;
  fingerprint: string;
  public_key: string;
  bound_at: number;
  release_at: number | null;
  ended_at: number | null;
  handover: number;
}

/** The key a wallet has right now. */
export const keyOf = (address: string): UserKey | undefined =>
  get<UserKey>("SELECT * FROM user_keys WHERE address = ? AND ended_at IS NULL AND (release_at IS NULL OR release_at > ?) ORDER BY id DESC LIMIT 1", address, now());

/** Whether a wallet had named a key by that moment (and still had it): its launches are expected to carry the key's
 *  signature. */
export const hadKeyAt = (address: string, ts: number): boolean =>
  !!get("SELECT 1 FROM user_keys WHERE address = ? AND bound_at <= ? AND (ended_at IS NULL OR ended_at > ?) AND (release_at IS NULL OR release_at > ?)", address, ts, ts, ts);

function keysOut(address: string) {
  const k = keyOf(address);
  return {
    address,
    key: k ? { fingerprint: k.fingerprint, public_key: k.public_key, bound_at: k.bound_at, release_at: k.release_at, handover: !!k.handover } : null,
    history: all<UserKey>("SELECT * FROM user_keys WHERE address = ? ORDER BY id DESC LIMIT 50", address)
      .filter((x) => x.id !== k?.id)
      .map((x) => ({ fingerprint: x.fingerprint, bound_at: x.bound_at, ended_at: x.ended_at ?? x.release_at, handover: !!x.handover })),
  };
}

/** For a wallet that has a quantum key: the key has to have signed the same text as the wallet. */
export function demandKey(address: string, body: Record<string, unknown>, action: string, fields: Record<string, string | number>) {
  const k = keyOf(address);
  if (!k) return;
  if (!verifies(k.public_key, String(body.quantum ?? ""), signedMessage(action, address, String(body.nonce), fields)))
    throw new HttpError(401, "this wallet has a quantum key, and it has not signed this", "quantum");
}

route("GET", "/api/quantum/keys/:a", (r) => keysOut(addr(r.params.a)));

/** Names a wallet's key: signed by the wallet and by the key ("proof"); and by the key before it, when there is one. */
route(
  "POST",
  "/api/quantum/bind",
  async (r) => {
    const b = await r.json();
    const key = String(b.key ?? "");
    const pk = fromBase64(key, PQ_KEY_BYTES);
    if (!pk) throw new HttpError(400, "that is not an ML-DSA-65 public key", "key");
    const fingerprint = fingerprintOf(pk);
    const fields = { Key: fingerprint };
    const address = await verifyAction(b, "bind-quantum-key", fields);
    const text = signedMessage("bind-quantum-key", address, String(b.nonce), fields);
    if (!verifies(key, String(b.proof ?? ""), text)) throw new HttpError(401, "the quantum key has not signed this", "quantum");
    const old = keyOf(address);
    if (old?.fingerprint === fingerprint) {
      // the key itself has just spoken, so a release that was waiting is off
      run("UPDATE user_keys SET release_at = NULL WHERE id = ?", old.id);
      return keysOut(address);
    }
    if (old && !verifies(old.public_key, String(b.old ?? ""), text)) throw new HttpError(409, "this wallet has another quantum key, which has to agree to this", "bound");
    tx(() => {
      run("UPDATE user_keys SET ended_at = COALESCE(release_at, ?) WHERE address = ? AND ended_at IS NULL", now(), address);
      if (old) run("UPDATE user_keys SET ended_at = ?, release_at = NULL WHERE id = ?", now(), old.id);
      run("INSERT INTO user_keys (address, fingerprint, public_key, bound_at, handover) VALUES (?, ?, ?, ?, ?)", address, fingerprint, key, now(), old ? 1 : 0);
    });
    return keysOut(address);
  },
  LIMITS.write,
);

/** Lets a key go: at once when the key signed too, else in a week. */
route(
  "POST",
  "/api/quantum/release",
  async (r) => {
    const b = await r.json();
    const address = addr(b.address);
    const k = keyOf(address);
    if (!k) throw new HttpError(404, "this wallet has no quantum key", "not-found");
    const fields = { Key: k.fingerprint };
    await verifyAction(b, "release-quantum-key", fields);
    if (verifies(k.public_key, String(b.quantum ?? ""), signedMessage("release-quantum-key", address, String(b.nonce), fields)))
      run("UPDATE user_keys SET ended_at = ?, release_at = NULL WHERE id = ?", now(), k.id);
    else run("UPDATE user_keys SET release_at = COALESCE(release_at, ?) WHERE id = ?", now() + RELEASE_S, k.id);
    return keysOut(address);
  },
  LIMITS.write,
);

/** The key refuses to be let go. Only its own signature counts: the wallet may be in other hands by now. */
route(
  "POST",
  "/api/quantum/keep",
  async (r) => {
    const b = await r.json();
    const address = addr(b.address);
    const k = keyOf(address);
    if (!k) throw new HttpError(404, "this wallet has no quantum key", "not-found");
    takeNonce(b.nonce);
    if (!verifies(k.public_key, String(b.quantum ?? ""), signedMessage("keep-quantum-key", address, String(b.nonce), { Key: k.fingerprint }))) throw new HttpError(401, "the quantum key has not signed this", "quantum");
    run("UPDATE user_keys SET release_at = NULL WHERE id = ?", k.id);
    return keysOut(address);
  },
  LIMITS.write,
);

// ---------------------------------------------------------------------------------------------- what the site asks for

/** Something signed for people to try the check on: a few words about the key itself. */
const SAMPLE = (() => {
  const text = ["XLaunch quantum key", "This key signs every token launched on xlaunch.fun.", `algorithm: ${PQ_ALG} (FIPS 204)`, `key: ${FINGERPRINT}`].join("\n");
  return { text, sig: toBase64(ml_dsa65.sign(utf8(text), secretKey)) };
})();

/** The launchpad's keys and how many launches carry a signature. */
route("GET", "/api/quantum", () => {
  const n = get<{ signed: number; own: number }>("SELECT COALESCE(SUM(quantum >= 1), 0) signed, COALESCE(SUM(quantum = 2), 0) own FROM tokens WHERE hidden = 0")!;
  return {
    alg: PQ_ALG,
    precompile: PQ_PRECOMPILE,
    keys: all<{ fingerprint: string; public_key: string; since: number; until: number | null }>("SELECT fingerprint, public_key, since, until FROM pq_keys ORDER BY until IS NOT NULL, since DESC"),
    signed: n.signed,
    creatorSigned: n.own,
    sample: SAMPLE,
  };
});

/** A token's metadata file as it is stored, for a check in the browser: hashing it has to give the link the token's
 *  contract holds, so it doesn't matter that the bytes come from us. */
route(
  "GET",
  "/api/tokens/:a/metadata",
  async (r) => {
    const t = get<{ metadata_uri: string; quantum: number }>("SELECT metadata_uri, quantum FROM tokens WHERE address = ?", addr(r.params.a));
    if (!t) throw new HttpError(404, "token not found", "not-found");
    const cid = t.metadata_uri.startsWith("data:") ? null : cidOf(t.metadata_uri);
    if (!cid) return { uri: t.metadata_uri.startsWith("data:") ? "" : t.metadata_uri, text: null, quantum: 0 };
    try {
      return { uri: t.metadata_uri, text: (await metadata(cid)).toString("utf8"), quantum: Math.max(0, t.quantum) };
    } catch {
      throw new HttpError(502, "the metadata file can't be reached right now, try again", "ipfs");
    }
  },
  LIMITS.heavy,
);
