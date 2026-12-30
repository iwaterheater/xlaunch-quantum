import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import type { Hex } from "viem";
import { apiGet, apiPost } from "@/lib/api";
import { getNonce, signedPost } from "@/lib/auth";
import { signedMessage } from "@/lib/chain/message";
import type { SignAction } from "@/lib/chain/wallet";
import type { QuantumInfo } from "./check";
import { isUnlocked, publicKeyOf, signWithKey } from "./keystore";
import { sign as mlSign, type KeyPair } from "./mldsa";
import { fingerprintOf, toBase64 } from "./statement";

// Which quantum key a wallet named as its owner's (api/src/quantum.ts). Naming takes both signatures over one text;
// from then on the wallet alone can't replace the key or edit the profile, only ask to let the key go, which takes a
// week and which the key can refuse.

export interface WalletKey {
  fingerprint: Hex;
  /** base64 */
  public_key: string;
  bound_at: number;
  /** The wallet asked to let the key go: it goes at this time unless the key says no. */
  release_at: number | null;
  /** The key before it agreed to this one. */
  handover: boolean;
}
export interface WalletKeys {
  address: string;
  key: WalletKey | null;
  history: { fingerprint: Hex; bound_at: number; ended_at: number | null; handover: boolean }[];
}

/** The launchpad's own keys, the number of signed launches, and a signed sample. */
export const useQuantumInfo = () => useQuery({ queryKey: ["quantum"], queryFn: () => apiGet<QuantumInfo>("/api/quantum"), staleTime: 60_000 });

export function useWalletKeys(address: string | undefined) {
  const a = address?.toLowerCase();
  return useQuery({ queryKey: ["quantum-keys", a], queryFn: () => apiGet<WalletKeys>(`/api/quantum/keys/${a}`), enabled: !!a, staleTime: 15_000 });
}
/** Puts a fresh answer in place, and has the profiles that show the key read again. */
export function useSetWalletKeys() {
  const qc = useQueryClient();
  return useCallback(
    (k: WalletKeys) => {
      qc.setQueryData(["quantum-keys", k.address], k);
      qc.invalidateQueries({ queryKey: ["profile"] });
      qc.invalidateQueries({ queryKey: ["profiles"] });
    },
    [qc],
  );
}

/** Names a key: the wallet signs, the key signs the same text, and so does the key it replaces. */
export function bindKey(wallet: string, sign: SignAction, next: KeyPair, old?: KeyPair) {
  const key = fingerprintOf(next.publicKey);
  return signedPost<WalletKeys>("/api/quantum/bind", "bind-quantum-key", wallet, sign, { key: toBase64(next.publicKey) }, { Key: key }, async (text) => ({
    proof: toBase64(await mlSign(text, next.secretKey)),
    ...(old ? { old: toBase64(await mlSign(text, old.secretKey)) } : {}),
  }));
}

/** Lets a wallet's key go: now when that key is open here and signs too, in a week when it is lost. */
export function releaseKey(wallet: string, sign: SignAction, key: WalletKey) {
  const here = isUnlocked(wallet) && fingerprintOf(publicKeyOf(wallet)) === key.fingerprint;
  return signedPost<WalletKeys>("/api/quantum/release", "release-quantum-key", wallet, sign, {}, { Key: key.fingerprint }, async (text) => (here ? { quantum: toBase64(await signWithKey(wallet, text)) } : {}));
}

/** The open key refuses to be let go. The wallet isn't asked: it may be the one that was stolen. */
export async function keepKey(wallet: string, key: WalletKey) {
  const nonce = await getNonce();
  const text = signedMessage("keep-quantum-key", wallet, nonce, { Key: key.fingerprint });
  return apiPost<WalletKeys>("/api/quantum/keep", { address: wallet.toLowerCase(), nonce, quantum: toBase64(await signWithKey(wallet, text)) });
}
