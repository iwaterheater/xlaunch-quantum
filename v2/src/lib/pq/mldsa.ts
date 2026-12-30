import { PQ_KEY_BYTES, PQ_SIG_BYTES, utf8 } from "./statement";

// ML-DSA-65 in the browser, loaded only when something is signed or checked. The library is @noble/post-quantum; the
// same signatures check in X Layer's own verifier (precompile.ts), which is what shows both read the standard alike.

let lib: Promise<typeof import("@noble/post-quantum/ml-dsa.js")> | undefined;
const mldsa = async () => (await (lib ??= import("@noble/post-quantum/ml-dsa.js"))).ml_dsa65;

export interface KeyPair {
  publicKey: Uint8Array;
  secretKey: Uint8Array;
}

/** The key pair a 32-byte seed stands for: the seed alone is the whole key. */
export const keysOf = async (seed: Uint8Array): Promise<KeyPair> => (await mldsa()).keygen(seed);

const bytes = (m: string | Uint8Array) => (typeof m === "string" ? utf8(m) : m);

export const sign = async (message: string | Uint8Array, secretKey: Uint8Array): Promise<Uint8Array> => (await mldsa()).sign(bytes(message), secretKey);

export async function verify(publicKey: Uint8Array, signature: Uint8Array, message: string | Uint8Array): Promise<boolean> {
  if (publicKey.length !== PQ_KEY_BYTES || signature.length !== PQ_SIG_BYTES) return false;
  try {
    return (await mldsa()).verify(signature, bytes(message), publicKey);
  } catch {
    return false; // a key or a signature that isn't one
  }
}
