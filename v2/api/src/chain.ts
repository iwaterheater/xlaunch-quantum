// Reads from X Layer: one viem client over the configured RPCs (the next one is tried when one fails), with calls made
// at the same moment packed into one multicall.
import { BaseError, ContractFunctionRevertedError, ContractFunctionZeroDataError, createPublicClient, defineChain, fallback, http } from "viem";
import { CHAIN_ID, CONTRACTS } from "../../src/config/contracts.ts";
import { CONFIG } from "./config.ts";

export const xlayer = defineChain({
  id: CHAIN_ID,
  name: "X Layer",
  nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
  rpcUrls: { default: { http: CONFIG.rpcs } },
  contracts: { multicall3: { address: CONTRACTS.multicall } },
});

/** Since when no node has given an answer, ms; 0 while they do. */
export let silentSince = 0;

/** True once it is clear that none of them answers: each has had its time. */
export const nodesSilent = () => silentSince > 0 && Date.now() - silentSince > 10_000;

/** How long a node that didn't answer is left alone, ms: longer than it takes to find all of them silent. */
const REST = 25_000;
/**
 * One of the nodes. A silent one is not asked again for a while, so that whoever reads next goes straight to one that
 * answers, or hears at once that none does. One over its limit says how long to wait, which can be minutes, and viem
 * would wait that long, for every read, without a word: that is kept from it.
 */
function node(url: string) {
  let restsUntil = 0;
  const ask: typeof fetch = async (to, init) => {
    if (Date.now() < restsUntil) throw new Error("no answer from this node a moment ago");
    silentSince ||= Date.now();
    const r = await fetch(to, init).catch((e) => {
      restsUntil = Date.now() + REST;
      throw e;
    });
    if (r.ok) silentSince = 0;
    if (!r.headers.has("retry-after")) return r;
    const headers = new Headers(r.headers);
    headers.delete("retry-after");
    return new Response(r.body, { status: r.status, statusText: r.statusText, headers });
  };
  return http(url, { timeout: 8_000, retryCount: 0, fetchFn: ask });
}

// The list is gone through again half a second and a second later: enough for nodes that count requests by the second.
export const client = createPublicClient({
  chain: xlayer,
  transport: fallback(CONFIG.rpcs.map(node), { retryCount: 2, retryDelay: 500 }),
  batch: { multicall: { wait: 20, batchSize: 8192 } },
});

/** True when a read failed because the contract itself said no; false when no node answered. */
export const refused = (e: unknown): boolean =>
  e instanceof BaseError && !!e.walk((x) => x instanceof ContractFunctionRevertedError || x instanceof ContractFunctionZeroDataError);

/** What went wrong, on one line and without the node's address: a paid one has its key in there. */
export const inShort = (e: unknown): string =>
  (e instanceof BaseError ? `${e.shortMessage} ${e.details ?? ""}` : String((e as Error)?.message ?? e)).replace(/\s+/g, " ").trim().slice(0, 200);

/** Stops the process when the RPC serves another network. */
export async function checkChain(): Promise<void> {
  try {
    const got = await client.getChainId();
    if (got === CHAIN_ID) return;
    console.error(`The RPC serves chain ${got}, not ${CHAIN_ID} (X Layer): check RPC_URL.`);
  } catch (e) {
    console.warn("couldn't check the RPC's network:", inShort(e));
    return;
  }
  process.exit(1);
}

/** A lowercase address, or "" when `a` isn't one. */
export const norm = (a: unknown): string => (typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a) ? a.toLowerCase() : "");
