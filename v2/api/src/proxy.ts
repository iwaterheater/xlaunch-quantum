// POST /api/rpc: the site's reads of the chain, so the RPC keys stay here and a browser never meets a public endpoint's
// limits or CORS. Only what the site and viem use passes. Reads that any two visitors would ask in the same moment are
// answered once: each is kept for two seconds, about two blocks.
import { CONFIG } from "./config.ts";
import { Buckets, clientIp, rateKey } from "./guard.ts";
import { HttpError, readBody, route, tooMany } from "./http.ts";

const CACHED = new Set(["eth_call", "eth_chainId", "eth_blockNumber", "eth_getBalance", "eth_getCode", "eth_getBlockByNumber", "eth_gasPrice", "eth_maxPriorityFeePerGas", "eth_feeHistory", "net_version"]);
const PASSED = new Set([...CACHED, "eth_estimateGas", "eth_getTransactionCount", "eth_getTransactionReceipt", "eth_getTransactionByHash", "eth_getLogs"]);
const TTL = 2_000;
const MAX_ENTRIES = 5_000;
/** What a caller gets when no RPC answered. Not the usual "internal error" (-32603): viem reads that one as a contract
 *  that reverted, and the site would tell people there is no market. This one it retries. */
const NO_ANSWER = { code: -32005, message: "the RPC did not answer, try again" };

interface Call {
  jsonrpc?: string;
  id?: unknown;
  method?: unknown;
  params?: unknown;
}
type Answer = { result: unknown } | { error: unknown };

const cache = new Map<string, { at: number; answer: Answer }>();
const inflight = new Map<string, Promise<Answer>>();
const perIp = new Buckets(200, 10_000);
const total = new Buckets(CONFIG.rpcProxyLimit, 10_000);

/** X Layer's public RPCs refuse a batch of more than ten calls, as a whole. */
const BATCH = 10;

/** The RPC asked first. When another one had to answer, that one is, for a minute; then the first of the list again. */
let preferred = 0;
let backAt = 0;
function prefer(at: number) {
  if (at !== preferred) backAt = Date.now() + 60_000;
  preferred = at;
}
/** What an RPC says about a batch it refuses as a whole: one error for all of it, or the same one for every call. "" for
 *  real answers. */
function refusal(j: unknown): string {
  const says = (x: unknown) => String((x as { error?: { message?: unknown } } | null)?.error?.message ?? "");
  if (!Array.isArray(j)) return says(j) || "not a batch answer";
  return j.length && j.every((x) => /batch/i.test(says(x))) ? says(j[0]) : "";
}

/** Sends calls to the first RPC that answers. */
async function forward(calls: Call[]): Promise<Answer[]> {
  const body = JSON.stringify(calls.map((c, i) => ({ jsonrpc: "2.0", id: i, method: c.method, params: c.params ?? [] })));
  let why = "";
  if (preferred && Date.now() > backAt) preferred = 0;
  for (let i = 0; i < CONFIG.rpcProxies.length; i++) {
    const at = (preferred + i) % CONFIG.rpcProxies.length;
    try {
      const r = await fetch(CONFIG.rpcProxies[at], { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(12_000) });
      const j = (await r.json().catch(() => null)) as ({ id: number } & Partial<{ result: unknown; error: unknown }>)[] | null;
      const said = j ? refusal(j) : "";
      // An RPC with a smaller limit than ours gets the batch in halves.
      if (calls.length > 1 && /batch/i.test(said)) {
        prefer(at);
        const half = calls.length >> 1;
        return (await Promise.all([forward(calls.slice(0, half)), forward(calls.slice(half))])).flat();
      }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      if (!Array.isArray(j) || said) throw new Error(said || "not a batch answer");
      const by = new Map(j.map((x) => [x.id, x]));
      prefer(at);
      return calls.map((_, k) => {
        const x = by.get(k);
        if (x && "result" in x) return { result: x.result };
        return { error: x?.error ?? NO_ANSWER };
      });
    } catch (e) {
      why = `${new URL(CONFIG.rpcProxies[at]).host}: ${(e as Error).message}`;
      console.error("rpc proxy:", why);
    }
  }
  throw new Error(why);
}

setInterval(() => {
  const old = Date.now() - TTL;
  for (const [k, v] of cache) if (v.at < old) cache.delete(k);
}, 5_000).unref();

/** Calls waiting for the end of this tick, sent in batches. */
let waiting: { call: Call; done: (a: Answer) => void; fail: (e: Error) => void }[] = [];
function ask(call: Call): Promise<Answer> {
  return new Promise((done, fail) => {
    waiting.push({ call, done, fail });
    if (waiting.length === 1)
      setTimeout(() => {
        const all = waiting;
        waiting = [];
        for (let i = 0; i < all.length; i += BATCH) {
          const part = all.slice(i, i + BATCH);
          forward(part.map((x) => x.call)).then(
            (a) => part.forEach((x, k) => x.done(a[k])),
            (e) => part.forEach((x) => x.fail(e)),
          );
        }
      }, 3);
  });
}

function answer(call: Call): Promise<Answer> {
  if (!CACHED.has(call.method as string)) return ask(call);
  const key = `${call.method as string}|${JSON.stringify(call.params ?? [])}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return Promise.resolve(hit.answer);
  let job = inflight.get(key);
  if (!job) {
    job = ask(call)
      .then((a) => {
        if ("result" in a) {
          if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value!);
          cache.set(key, { at: Date.now(), answer: a });
        }
        return a;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, job);
  }
  return job;
}

route("POST", "/api/rpc", async (r) => {
  let body: unknown;
  try {
    body = JSON.parse((await readBody(r.raw, 256 * 1024)).toString("utf8"));
  } catch (e) {
    throw e instanceof HttpError ? e : new HttpError(400, "bad json");
  }
  const calls = (Array.isArray(body) ? body : [body]) as Call[];
  if (!calls.length || calls.length > 60) throw new HttpError(400, "send 1 to 60 calls");
  const wait = perIp.hit(rateKey(clientIp(r.raw)), calls.length) || total.hit("all", calls.length);
  if (wait) throw tooMany(wait);
  const out = await Promise.all(
    calls.map(async (c) => {
      const id = c?.id ?? null;
      if (!c || typeof c !== "object" || !PASSED.has(c.method as string)) return { jsonrpc: "2.0", id, error: { code: -32601, message: "method not allowed" } };
      try {
        return { jsonrpc: "2.0", id, ...(await answer(c)) };
      } catch {
        return { jsonrpc: "2.0", id, error: NO_ANSWER };
      }
    }),
  );
  return Array.isArray(body) ? out : out[0];
});
