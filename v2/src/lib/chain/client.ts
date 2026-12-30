import { createPublicClient, fallback, http, type PublicClient, type Transport } from "viem";
import { PUBLIC_RPC, rpcUrl, xlayer } from "@/config/network";

// Reads of the chain. They go to our API's RPC proxy; calls made in the same moment travel together (contract reads
// inside one multicall, everything else in one HTTP batch), so a page that asks ten things costs one request.

let client: PublicClient<Transport, typeof xlayer> | undefined;
export const chain = () =>
  (client ??= createPublicClient({
    chain: xlayer,
    transport: http(rpcUrl(), { batch: { wait: 8, batchSize: 20 }, timeout: 15_000, retryCount: 2 }),
    batch: { multicall: { wait: 8 } },
    // a block comes about every second
    pollingInterval: 1_000,
  }));

let node: PublicClient | undefined;
/** X Layer's public node, for what a visitor should not have to take from us; our proxy only when it doesn't answer. */
export const publicChain = () =>
  (node ??= createPublicClient({
    chain: xlayer,
    transport: fallback([http(PUBLIC_RPC, { timeout: 10_000, retryCount: 1 }), http(rpcUrl(), { timeout: 15_000 })]),
    batch: { multicall: { wait: 4 } },
  }) as PublicClient);

/** The time now by the network's newest block, in seconds: a clock that is right even where the visitor's own isn't. */
export const chainTime = () =>
  chain()
    .getBlock()
    .then((b) => Number(b.timestamp))
    .catch(() => Math.floor(Date.now() / 1000));
