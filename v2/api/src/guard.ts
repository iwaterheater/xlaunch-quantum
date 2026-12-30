// Who is asking and how often: the client's IP behind Cloudflare and nginx, and small in-memory token buckets.
import type { IncomingMessage } from "node:http";
import { BlockList, isIP } from "node:net";

// Cloudflare's published edge ranges, from https://www.cloudflare.com/ips-v4 and https://www.cloudflare.com/ips-v6
// (fetched 4 Dec 2026). Cloudflare changes them rarely; update this list when it does.
const CF_V4 = [
  "173.245.48.0/20",
  "103.21.244.0/22",
  "103.22.200.0/22",
  "103.31.4.0/22",
  "141.101.64.0/18",
  "108.162.192.0/18",
  "190.93.240.0/20",
  "188.114.96.0/20",
  "197.234.240.0/22",
  "198.41.128.0/17",
  "162.158.0.0/15",
  "104.16.0.0/13",
  "104.24.0.0/14",
  "172.64.0.0/13",
  "131.0.72.0/22",
];
const CF_V6 = ["2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32", "2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32"];

const cloudflare = new BlockList();
for (const c of CF_V4) cloudflare.addSubnet(c.split("/")[0], Number(c.split("/")[1]), "ipv4");
for (const c of CF_V6) cloudflare.addSubnet(c.split("/")[0], Number(c.split("/")[1]), "ipv6");

/** "::ffff:1.2.3.4" → "1.2.3.4". */
const unmap = (ip: string) => (ip.startsWith("::ffff:") && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip);
const isCloudflare = (ip: string) => {
  const v = isIP(ip);
  return v === 4 ? cloudflare.check(ip, "ipv4") : v === 6 ? cloudflare.check(ip, "ipv6") : false;
};
const header = (req: IncomingMessage, name: string): string | undefined => {
  const v = req.headers[name];
  return Array.isArray(v) ? v.join(",") : v;
};

/**
 * The client's IP. Requests reach the API from nginx, which appends the address it saw to X-Forwarded-For: that last
 * hop is the only part nobody outside can forge. When it is a Cloudflare edge (nginx was not told to restore the
 * visitor's address), Cloudflare's own cf-connecting-ip names the visitor. Without X-Forwarded-For the request is local.
 */
export function clientIp(req: IncomingMessage): string {
  const socket = unmap(req.socket.remoteAddress ?? "");
  const xff = header(req, "x-forwarded-for");
  if (xff === undefined) return socket;
  const hop = unmap(xff.split(",").pop()!.trim());
  if (!isIP(hop)) return socket;
  if (isCloudflare(hop)) {
    const cf = unmap((header(req, "cf-connecting-ip") ?? "").trim());
    if (isIP(cf)) return cf;
  }
  return hop;
}

/** A request made on the server itself (curl 127.0.0.1:8890): no X-Forwarded-For, from a loopback address. */
export function isLocal(req: IncomingMessage): boolean {
  if (req.headers["x-forwarded-for"] !== undefined) return false;
  const a = unmap(req.socket.remoteAddress ?? "");
  return a === "::1" || a.startsWith("127.");
}

/** The key rate limits count by: the IP, or its /64 for IPv6 (one host usually holds a whole /64). */
export function rateKey(ip: string): string {
  if (isIP(ip) !== 6) return ip;
  const [head, tail] = ip.split("%")[0].split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return groups
    .slice(0, 4)
    .map((g) => (parseInt(g, 16) || 0).toString(16))
    .join(":") + "::/64";
}

const registry: Buckets[] = [];

/**
 * Token buckets per key: `size` at once, refilled at `size` per `windowMs`. Bounded: keys idle long enough to be
 * full again are dropped every half minute, and when `maxKeys` is reached the least recently used go first.
 */
export class Buckets {
  private m = new Map<string, { left: number; at: number }>();
  constructor(
    private size: number,
    private windowMs: number,
    private maxKeys = 20_000,
  ) {
    registry.push(this);
  }

  /** Takes `n` from `key`'s bucket: 0 when it had them, else the ms until it will (nothing is taken then). */
  hit(key: string, n = 1): number {
    const now = Date.now();
    let b = this.m.get(key);
    if (b) {
      this.m.delete(key); // re-inserted below: the map stays in least-recently-used order
      b.left = Math.min(this.size, b.left + ((now - b.at) / this.windowMs) * this.size);
      b.at = now;
    } else {
      if (this.m.size >= this.maxKeys) this.sweep(now);
      while (this.m.size >= this.maxKeys) this.m.delete(this.m.keys().next().value!);
      b = { left: this.size, at: now };
    }
    this.m.set(key, b);
    if (b.left >= n) {
      b.left -= n;
      return 0;
    }
    return Math.ceil(((n - b.left) / this.size) * this.windowMs);
  }

  /** Drops the keys idle for a whole window (already full again). Oldest first, so it stops at the first busy one. */
  sweep(now = Date.now()) {
    for (const [k, b] of this.m) {
      if (now - b.at < this.windowMs) break;
      this.m.delete(k);
    }
  }
}
setInterval(() => registry.forEach((b) => b.sweep()), 30_000).unref();

/** Limits per client (rateKey) on /api. */
export const LIMITS = {
  /** Every /api request: about 120 per 10 s. */
  api: new Buckets(120, 10_000),
  /** Heavy reads (wallet PnL, candles, holder stats, traders): 20 at once, then 1 a second. */
  heavy: new Buckets(20, 20_000),
  /** Writes (nonce, sign-in, logout, follow, notes, profile, trade-failure): 20 a minute. */
  write: new Buckets(20, 60_000),
};
