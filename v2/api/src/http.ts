// A tiny router over node:http: patterns like "/api/tokens/:a/trades", JSON in and out, errors as {error, code}.
// Every /api request also passes a per-client rate limit (guard.ts); routes can add a stricter one.
import type { IncomingMessage, ServerResponse } from "node:http";
import { BaseError } from "viem";
import { Buckets, clientIp, LIMITS, rateKey } from "./guard.ts";
import { norm } from "./chain.ts";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public headers?: Record<string, string>,
  ) {
    super(message);
  }
}

/** A 429 that says when to come back. */
export const tooMany = (waitMs: number, what = "too many requests, slow down") =>
  new HttpError(429, what, "rate", { "retry-after": String(Math.max(1, Math.ceil(waitMs / 1000))) });

export interface Req {
  method: string;
  path: string;
  params: Record<string, string>;
  query: URLSearchParams;
  headers: IncomingMessage["headers"];
  raw: IncomingMessage;
  json<T = Record<string, unknown>>(): Promise<T>;
}

/** Return one from a handler to answer with another status than 200. */
export class Reply {
  constructor(
    public status: number,
    public body: unknown,
  ) {}
}

/** Return one from a handler to send the browser elsewhere (302). */
export class Redirect {
  constructor(public location: string) {}
}

type Handler = (r: Req) => unknown | Promise<unknown>;
const table: { method: string; re: RegExp; keys: string[]; h: Handler; limit?: Buckets }[] = [];

/** Adds a route; `limit` is a stricter per-client limit on top of the one every /api request passes. */
export function route(method: string, pattern: string, h: Handler, limit?: Buckets) {
  const keys: string[] = [];
  const re = new RegExp(
    "^" +
      pattern.replace(/\/:(\w+)/g, (_, k) => {
        keys.push(k);
        return "/([^/]+)";
      }) +
      "/?$",
  );
  table.push({ method, re, keys, h, limit });
}

const MAX_JSON = 64 * 1024;
/**
 * The request body, at most `max` bytes. With a content-length (browsers always send one) the bytes go straight
 * into one buffer of that size, so a big upload is not held twice while it is joined.
 */
export function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  const declared = Number(req.headers["content-length"]);
  const known = req.headers["content-length"] !== undefined && Number.isSafeInteger(declared) && declared >= 0;
  if (known && declared > max) {
    req.destroy();
    return Promise.reject(new HttpError(413, "too large"));
  }
  return new Promise((ok, fail) => {
    const into = known ? Buffer.allocUnsafe(declared) : null;
    const parts: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      if (size + c.length > (into ? into.length : max)) {
        fail(new HttpError(413, "too large"));
        req.destroy();
        return;
      }
      if (into) c.copy(into, size);
      else parts.push(c);
      size += c.length;
    });
    req.on("end", () => ok(into ? into.subarray(0, size) : Buffer.concat(parts)));
    req.on("error", fail);
  });
}

export function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers });
  res.end(text);
}

function fail(res: ServerResponse, method: string, path: string, e: unknown) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  if (e instanceof HttpError) send(res, e.status, { error: e.message, ...(e.code ? { code: e.code } : {}) }, e.headers);
  else if (e instanceof URIError) send(res, 400, { error: "bad path" });
  else if (e instanceof BaseError) {
    console.error(method, path, e.shortMessage);
    send(res, 502, { error: "the network did not answer, try again", code: "rpc" });
  } else {
    console.error(method, path, (e as Error)?.stack ?? e);
    send(res, 500, { error: "server error" });
  }
}

/** Runs the matching route; false when none matched. Never throws: errors become 4xx/5xx answers. */
export async function dispatch(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const method = req.method ?? "GET";
  let path = "?";
  try {
    const url = new URL(req.url ?? "/", "http://x");
    path = url.pathname;
    const key = path.startsWith("/api/") ? rateKey(clientIp(req)) : "";
    if (key) {
      const wait = LIMITS.api.hit(key);
      if (wait) throw tooMany(wait);
    }
    for (const r of table) {
      if (r.method !== method) continue;
      const m = r.re.exec(path);
      if (!m) continue;
      if (r.limit && key) {
        const wait = r.limit.hit(key);
        if (wait) throw tooMany(wait);
      }
      const params: Record<string, string> = {};
      r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1]))); // a bad %-escape is a URIError: 400
      let cached: unknown;
      const q: Req = {
        method,
        path,
        params,
        query: url.searchParams,
        headers: req.headers,
        raw: req,
        async json<T>() {
          if (cached === undefined) {
            const buf = await readBody(req, MAX_JSON);
            try {
              cached = buf.length ? JSON.parse(buf.toString("utf8")) : {};
            } catch {
              throw new HttpError(400, "bad json");
            }
          }
          return cached as T;
        },
      };
      const out = await r.h(q);
      if (res.headersSent) return true;
      if (out instanceof Redirect) {
        res.writeHead(302, { location: out.location, "cache-control": "no-store" });
        res.end();
      } else if (out instanceof Reply) send(res, out.status, out.body);
      else send(res, 200, out ?? { ok: true });
      return true;
    }
    return false;
  } catch (e) {
    fail(res, method, path, e);
    return true;
  }
}

/** An address from a path or body, in lowercase, or a 400. */
export function addr(s: unknown): string {
  const a = norm(s);
  if (!a) throw new HttpError(400, "bad address");
  return a;
}
export const isAddr = (s: unknown): boolean => !!norm(s);

export const int = (v: string | null, def: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) && v !== null && v !== "" ? Math.min(max, Math.max(min, Math.floor(n))) : def;
};
