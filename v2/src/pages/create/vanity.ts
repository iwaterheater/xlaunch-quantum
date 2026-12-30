import { toHex } from "viem";
import { INIT_CODE_HASH, VANITY_SUFFIX } from "@/config/contracts";
import { DEPLOYER, tokenAddress, type LaunchKind } from "@/lib/chain/launch";
import { makeSearcher, type MineJob } from "./keccak";

// Every token's address ends in 0196, X Layer's chain id, unless the search takes too long. The address follows from
// the creator and a salt, not from the name or the image, so the search starts as soon as a wallet is connected and
// the form can show where the token will live before it is launched.

export interface Mined {
  kind: LaunchKind;
  creator: string;
  salt: `0x${string}`;
  /** The token's address-to-be. */
  token: string;
}

/** After this long any salt will do: the token then has an address without the ending. */
const LIMIT = 25_000;

const found = new Map<string, Promise<Mined>>();
const keyOf = (kind: LaunchKind, creator: string) => `${kind}|${creator.toLowerCase()}`;

/** The address the next launch of this wallet gets. Asking again gives the same one, until it is used. */
export function mineAddress(kind: LaunchKind, creator: string): Promise<Mined> {
  const key = keyOf(kind, creator);
  let p = found.get(key);
  if (!p) {
    p = search({ deployer: DEPLOYER[kind], creator: creator as `0x${string}`, initCodeHash: INIT_CODE_HASH[kind], suffix: VANITY_SUFFIX }).then((salt) => ({
      kind,
      creator,
      salt,
      token: tokenAddress(kind, creator, salt),
    }));
    found.set(key, p);
    p.catch(() => found.delete(key));
  }
  return p;
}

/** Drops an address once its token exists: nothing can be deployed there again. */
export const forgetAddress = (m: Pick<Mined, "kind" | "creator">) => void found.delete(keyOf(m.kind, m.creator));

const randomSalt = () => toHex(crypto.getRandomValues(new Uint8Array(32)));

function search(job: MineJob): Promise<`0x${string}`> {
  return new Promise((resolve) => {
    const workers: Worker[] = [];
    let settled = false;
    const finish = (salt: `0x${string}`) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      workers.forEach((w) => w.terminate());
      resolve(salt);
    };
    const timer = setTimeout(() => finish(randomSalt()), LIMIT);
    const here = () => void searchHere(job, () => settled).then((s) => s && finish(s));
    const threads = Math.min(Math.max((navigator.hardwareConcurrency ?? 2) - 1, 1), 8);
    try {
      for (let i = 0; i < threads; i++) {
        const w = new Worker(new URL("./vanity.worker.ts", import.meta.url), { type: "module" });
        w.onmessage = (e: MessageEvent<`0x${string}`>) => finish(e.data);
        w.onerror = (e) => {
          e.preventDefault();
          w.terminate();
          const at = workers.indexOf(w);
          if (at < 0) return;
          workers.splice(at, 1);
          if (!workers.length && !settled) here();
        };
        w.postMessage(job);
        workers.push(w);
      }
    } catch {
      // no workers here (old browser, strict CSP): on the main thread below
    }
    if (!workers.length) here();
  });
}

/** Without workers: 20 ms at a time, so the page stays responsive. */
async function searchHere(job: MineJob, stopped: () => boolean): Promise<`0x${string}` | null> {
  const next = makeSearcher(job);
  for (;;) {
    await new Promise((r) => setTimeout(r, 0));
    if (stopped()) return null;
    const until = performance.now() + 20;
    do {
      const hit = next(2048);
      if (hit) return hit;
    } while (performance.now() < until);
  }
}
