// Nonces, signed actions and sessions. The wallet signs a readable message with the action, its address, the details
// and the nonce (src/lib/chain/message.ts writes it for both sides). An ordinary wallet's signature is checked here; a
// smart account's by its own contract (EIP-1271, through viem). Sessions are kept as the sha256 of their token, so the
// database (and its backups) can't be used to sign in.
import { createHash, randomBytes } from "node:crypto";
import { recoverMessageAddress, type Hex } from "viem";
import { signedMessage } from "../../src/lib/chain/message.ts";
import { client, inShort } from "./chain.ts";
import { get, run } from "./db.ts";
import { addr, HttpError, type Req } from "./http.ts";

const NONCE_TTL = 10 * 60;
const SESSION_TTL = 7 * 24 * 3600;
const now = () => Math.floor(Date.now() / 1000);

const sessionKey = (token: string) => createHash("sha256").update(token).digest("hex");

export function newNonce() {
  const nonce = randomBytes(15).toString("hex");
  run("DELETE FROM nonces WHERE created_at < ?", now() - NONCE_TTL);
  run("INSERT INTO nonces (nonce, created_at) VALUES (?, ?)", nonce, now());
  return nonce;
}

/** Uses up a nonce we gave out; throws when it is not one. */
export function takeNonce(nonce: unknown) {
  if (typeof nonce !== "string" || !/^[0-9a-f]{30}$/.test(nonce)) throw new HttpError(400, "bad nonce", "nonce");
  const row = get<{ created_at: number }>("SELECT created_at FROM nonces WHERE nonce = ?", nonce);
  run("DELETE FROM nonces WHERE nonce = ?", nonce);
  if (!row || row.created_at < now() - NONCE_TTL) throw new HttpError(401, "nonce expired, try again", "nonce");
}

/**
 * Checks a signed action: body {address, nonce, signature} plus the fields listed in the message.
 * Returns the signer's address.
 */
export async function verifyAction(body: Record<string, unknown>, action: string, fields: Record<string, string | number> = {}): Promise<string> {
  const address = addr(body.address) as Hex;
  const signature = body.signature;
  if (typeof signature !== "string" || !/^0x[0-9a-fA-F]{2,20000}$/.test(signature)) throw new HttpError(400, "bad signature", "signature");
  takeNonce(body.nonce);
  const message = signedMessage(action, address, String(body.nonce), fields);
  let ok = false;
  if (signature.length === 132) ok = (await recoverMessageAddress({ message, signature: signature as Hex }).catch(() => "")).toLowerCase() === address;
  if (!ok) {
    try {
      // Only a contract can still say yes; asking about a plain wallet would just cost a call.
      const code = await client.getCode({ address });
      ok = !!code && (await client.verifyMessage({ address, message, signature: signature as Hex }));
    } catch (e) {
      console.error("verify:", inShort(e));
      throw new HttpError(502, "the network did not answer, try again", "rpc");
    }
  }
  if (!ok) throw new HttpError(401, "signature check failed", "signature");
  return address;
}

export async function createSession(body: Record<string, unknown>) {
  const address = await verifyAction(body, "sign-in");
  const token = randomBytes(24).toString("hex");
  const expires = now() + SESSION_TTL;
  run("DELETE FROM sessions WHERE expires < ?", now());
  run("INSERT INTO sessions (token, address, expires) VALUES (?, ?, ?)", sessionKey(token), address, expires);
  return { token, expires };
}

/** The token from "authorization: Bearer <token>", or null. */
function bearer(r: Req): string | null {
  const h = r.headers.authorization;
  const m = typeof h === "string" ? /^Bearer\s+([0-9a-f]{20,128})$/i.exec(h) : null;
  return m ? m[1].toLowerCase() : null;
}

/** The signed-in wallet, or null. */
export function viewer(r: Req): string | null {
  const t = bearer(r);
  if (!t) return null;
  const s = get<{ address: string; expires: number }>("SELECT address, expires FROM sessions WHERE token = ?", sessionKey(t));
  return s && s.expires > now() ? s.address : null;
}

/** Signs out: the session of the bearer token stops working. */
export function endSession(r: Req) {
  const t = bearer(r);
  if (t) run("DELETE FROM sessions WHERE token = ?", sessionKey(t));
}

export function mustViewer(r: Req): string {
  const v = viewer(r);
  if (!v) throw new HttpError(401, "sign in first", "signin");
  return v;
}
