import { createPublicClient, http, type PublicClient, type Transport } from "viem";
import { rpcUrl, xlayer } from "@/config/network";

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

/** The time now by the network's newest block, in seconds: a clock that is right even where the visitor's own isn't. */
export const chainTime = () =>
  chain()
    .getBlock()
    .then((b) => Number(b.timestamp))
    .catch(() => Math.floor(Date.now() / 1000));
