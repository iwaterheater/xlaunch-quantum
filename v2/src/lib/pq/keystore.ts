import { useSyncExternalStore } from "react";
import type { Hex } from "viem";
import { keysOf, sign, type KeyPair } from "./mldsa";
import { fingerprintOf, fromBase64, PQ_ALG, PQ_SEED_BYTES, toBase64, type QuantumSignature } from "./statement";

// A person's own quantum key. It is 32 random bytes made in this browser, never derived from the wallet: whoever breaks
// a wallet's key must learn nothing about this one. The bytes are kept only encrypted with a password (PBKDF2, then
// AES-GCM), here and in the backup file the owner saves; the open key lives in memory and is dropped after a while.
// Neither the key nor the password ever leaves the browser.

const ITERATIONS = 600_000;
/** An open key is forgotten after this long without use. */
const IDLE = 15 * 60_000;

/** An encrypted key, as this browser keeps it and as the backup file holds it. */
export interface StoredKey {
  app: "XLaunch";
  type: "quantum key";
  v: 1;
  alg: typeof PQ_ALG;
  /** The wallet it was made for (lowercase): a reminder, the key works without it. */
  wallet: string;
  fingerprint: Hex;
  createdAt: number;
  kdf: { name: "PBKDF2-SHA256"; iterations: number; salt: string };
  cipher: { name: "AES-256-GCM"; iv: string };
  box: string;
}

export class WrongPasswordError extends Error {
  constructor() {
    super("wrong password");
    this.name = "WrongPasswordError";
  }
}

const place = (wallet: string) => `xl-quantum:${wallet.toLowerCase()}`;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
const cache = new Map<string, { raw: string | null; key: StoredKey | null }>();

/** The key this browser keeps for a wallet, still encrypted. */
export function storedKey(wallet: string | undefined): StoredKey | null {
  if (!wallet) return null;
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(place(wallet));
  } catch {
    // storage blocked: no key here
  }
  const c = cache.get(wallet);
  if (c?.raw === raw) return c.key;
  let key: StoredKey | null = null;
  try {
    key = raw ? readKeyFile(raw) : null;
  } catch {
    // damaged: as if there were none; a backup can bring it back
  }
  cache.set(wallet, { raw, key });
  return key;
}

/** A key file's contents checked for shape; throws when it is none. */
export function readKeyFile(text: string): StoredKey {
  const k = JSON.parse(text) as StoredKey;
  const b64 = (s: unknown, n: number) => !!fromBase64(s, n);
  if (k?.type !== "quantum key" || k.v !== 1 || k.alg !== PQ_ALG || !/^0x[0-9a-f]{64}$/.test(k.fingerprint) || !b64(k.kdf?.salt, 16) || !b64(k.cipher?.iv, 12) || !b64(k.box, PQ_SEED_BYTES + 16) || !(k.kdf.iterations >= 100_000 && k.kdf.iterations <= 10_000_000))
    throw new Error("not a quantum key file");
  return k;
}

async function cipherKey(password: string, salt: Uint8Array, iterations: number) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password.normalize("NFKC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

// ---------- the open keys ----------
interface Open extends KeyPair {
  seed: Uint8Array;
  fingerprint: Hex;
  until: number;
}
const open = new Map<string, Open>();
setInterval(() => {
  for (const [w, k] of open) if (k.until < Date.now()) lockKey(w);
}, 30_000);

function keep(wallet: string, seed: Uint8Array, pair: KeyPair) {
  open.set(wallet.toLowerCase(), { ...pair, seed, fingerprint: fingerprintOf(pair.publicKey), until: Date.now() + IDLE });
  changed();
}

export function lockKey(wallet: string) {
  const k = open.get(wallet.toLowerCase());
  if (!k) return;
  k.secretKey.fill(0);
  k.seed.fill(0);
  open.delete(wallet.toLowerCase());
  changed();
}

/** Makes a new key, encrypted with `password`. Nothing is stored until saveKey: the owner saves the file first. */
export async function makeKey(wallet: string, password: string): Promise<{ stored: StoredKey; pair: KeyPair; seed: Uint8Array }> {
  const seed = crypto.getRandomValues(new Uint8Array(PQ_SEED_BYTES));
  const pair = await keysOf(seed);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await cipherKey(password, salt, ITERATIONS);
  const box = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, seed as BufferSource));
  const stored: StoredKey = {
    app: "XLaunch",
    type: "quantum key",
    v: 1,
    alg: PQ_ALG,
    wallet: wallet.toLowerCase(),
    fingerprint: fingerprintOf(pair.publicKey),
    createdAt: Math.floor(Date.now() / 1000),
    kdf: { name: "PBKDF2-SHA256", iterations: ITERATIONS, salt: toBase64(salt) },
    cipher: { name: "AES-256-GCM", iv: toBase64(iv) },
    box: toBase64(box),
  };
  return { stored, pair, seed };
}

/** Opens an encrypted key; throws WrongPasswordError when the password isn't the one. */
export async function openFile(k: StoredKey, password: string): Promise<{ pair: KeyPair; seed: Uint8Array }> {
  const key = await cipherKey(password, fromBase64(k.kdf.salt, 16)!, k.kdf.iterations);
  let seed: Uint8Array;
  try {
    seed = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(k.cipher.iv, 12)! as BufferSource }, key, fromBase64(k.box, PQ_SEED_BYTES + 16)! as BufferSource));
  } catch {
    throw new WrongPasswordError();
  }
  const pair = await keysOf(seed);
  if (fingerprintOf(pair.publicKey) !== k.fingerprint) throw new Error("this file's key does not match its fingerprint");
  return { pair, seed };
}

/** Keeps a key in this browser for a wallet, and leaves it open. */
export function saveKey(wallet: string, stored: StoredKey, opened: { pair: KeyPair; seed: Uint8Array }) {
  localStorage.setItem(place(wallet), JSON.stringify(stored));
  keep(wallet, opened.seed, opened.pair);
}

export function removeKey(wallet: string) {
  lockKey(wallet);
  localStorage.removeItem(place(wallet));
  changed();
}

export async function unlockKey(wallet: string, password: string): Promise<void> {
  const k = storedKey(wallet);
  if (!k) throw new Error("no quantum key in this browser");
  const o = await openFile(k, password);
  keep(wallet, o.seed, o.pair);
}

const alive = (wallet: string): Open => {
  const k = open.get(wallet.toLowerCase());
  if (!k) throw new Error("the quantum key is locked");
  k.until = Date.now() + IDLE;
  return k;
};
export const isUnlocked = (wallet: string | undefined) => !!wallet && open.has(wallet.toLowerCase());
/** The open key's public half. */
export const publicKeyOf = (wallet: string): Uint8Array => alive(wallet).publicKey;
/** A copy of the open key pair, for signing next to another key. */
export const pairOf = (wallet: string): KeyPair => {
  const k = alive(wallet);
  return { publicKey: k.publicKey, secretKey: k.secretKey.slice() };
};

/** Signs with the open key. */
export async function signWithKey(wallet: string, message: string | Uint8Array): Promise<Uint8Array> {
  return sign(message, alive(wallet).secretKey);
}
/** The same as the metadata and the API carry it: base64, with the public key. */
export async function signedWith(wallet: string, message: string): Promise<QuantumSignature> {
  const sig = await signWithKey(wallet, message);
  return { key: toBase64(publicKeyOf(wallet)), sig: toBase64(sig) };
}

/** Saves the encrypted key as a file. */
export function downloadKey(k: StoredKey) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(k, null, 2)], { type: "application/json" }));
  a.download = `xlaunch-quantum-key-${k.wallet.slice(2, 8)}-${k.fingerprint.slice(2, 8)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  // the same key changed in another tab
  addEventListener("storage", l);
  return () => {
    listeners.delete(l);
    removeEventListener("storage", l);
  };
};

/** The key this browser keeps for a wallet, and whether it is open right now. */
export function useQuantumKey(wallet: string | undefined): { key: StoredKey | null; unlocked: boolean } {
  const key = useSyncExternalStore(subscribe, () => storedKey(wallet));
  const unlocked = useSyncExternalStore(subscribe, () => isUnlocked(wallet));
  return { key, unlocked };
}
