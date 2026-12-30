import { concatHex, toHex } from "viem";
import { PUBLIC_RPC } from "@/config/network";
import { PQ_PRECOMPILE, utf8 } from "./statement";

// The network's own opinion on a signature: X Layer has an ML-DSA-65 verifier built in (a precompiled contract), and
// anyone may ask it for free. The question goes straight to X Layer's public node, not through our server.

export async function verifyOnChain(publicKey: Uint8Array, signature: Uint8Array, message: string | Uint8Array): Promise<boolean> {
  const body = {
    jsonrpc: "2.0",
    id: 1,
    method: "eth_call",
    params: [{ to: PQ_PRECOMPILE, data: concatHex([toHex(publicKey), toHex(signature), toHex(typeof message === "string" ? utf8(message) : message)]) }, "latest"],
  };
  const r = await fetch(PUBLIC_RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
  const j = (await r.json()) as { result?: string; error?: { message?: string } };
  if (typeof j.result !== "string") throw new Error(j.error?.message ?? "X Layer did not answer");
  // an empty answer would mean a node without the verifier: that is no answer about the signature
  if (j.result.length !== 66) throw new Error("this node has no ML-DSA-65 verifier");
  return BigInt(j.result) === 1n;
}
