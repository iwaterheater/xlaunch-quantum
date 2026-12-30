import { apiPost } from "./api";
import { signedMessage } from "./chain/message";
import type { SignAction } from "./chain/wallet";

// Signed actions (sign-in, edit profile): the backend hands out a nonce, the wallet signs a readable text with the
// action, the wallet, the fields and the nonce (lib/chain/message.ts), and the backend builds the same text to check the
// signature. No transaction, no gas.

export const getNonce = () => apiPost<{ nonce: string }>("/api/auth/nonce").then((r) => r.nonce);

/** Gets a nonce, has the wallet sign the action, and posts it with the payload. `also` adds more to the post, made from
 *  the very text the wallet signs: a quantum key's signature on it. */
export async function signedPost<T>(
  path: string,
  action: string,
  wallet: string,
  sign: SignAction,
  payload: Record<string, unknown> = {},
  fields: Record<string, string | number> = {},
  also?: (text: string) => Promise<Record<string, unknown>>,
): Promise<T> {
  const nonce = await getNonce();
  const more = await also?.(signedMessage(action, wallet, nonce, fields));
  const signature = await sign(action, nonce, fields);
  return apiPost<T>(path, { ...payload, ...more, address: wallet.toLowerCase(), nonce, signature });
}
