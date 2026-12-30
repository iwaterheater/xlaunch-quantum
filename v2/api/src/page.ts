// The site itself: the built files (v2/dist), and index.html for every page of the app with that page's own title,
// description and share card written in, because the crawlers that draw link previews don't run scripts.
// Everything is kept in memory (a few MB) and compressed once; a new build is noticed by index.html's date.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";
import { DOMAIN } from "../../src/config/brand.ts";
import { SUPPLY } from "../../src/config/contracts.ts";
import { quoteOr } from "../../src/config/quotes.ts";
import { norm } from "./chain.ts";
import { CONFIG } from "./config.ts";
import { all } from "./db.ts";
import { card } from "./card.ts";
import { coinUsd } from "./price.ts";
import { profileOf, tokenByAddress } from "./views.ts";

const br = promisify(brotliCompress);
const gz = promisify(gzip);

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".wasm": "application/wasm",
  ".mp4": "video/mp4",
};
const SQUEEZE = new Set([".js", ".css", ".json", ".svg", ".txt", ".xml", ".webmanifest", ".wasm"]);

interface File {
  data: Buffer;
  type: string;
  etag: string;
  squeeze: boolean;
  br?: Promise<Buffer>;
  gz?: Promise<Buffer>;
}
let files = new Map<string, File>();
let index = "";
let builtAt = 0;

const tagOf = (b: Buffer | string) => `"${createHash("sha256").update(b).digest("base64url").slice(0, 22)}"`;

function load() {
  const page = join(CONFIG.staticDir, "index.html");
  const at = existsSync(page) ? statSync(page).mtimeMs : 0;
  if (at === builtAt) return;
  const next = new Map<string, File>();
  const walk = (dir: string, url: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith(".")) continue;
      if (e.isDirectory()) walk(join(dir, e.name), `${url}/${e.name}`);
      else if (e.isFile() && !e.name.endsWith(".map")) {
        const data = readFileSync(join(dir, e.name));
        const ext = extname(e.name).toLowerCase();
        next.set(`${url}/${e.name}`, { data, type: TYPES[ext] ?? "application/octet-stream", etag: tagOf(data), squeeze: SQUEEZE.has(ext) && data.length > 1024 });
      }
    }
  };
  if (at) walk(CONFIG.staticDir.replace(/\/+$/, ""), "");
  files = next;
  index = at ? next.get("/index.html")!.data.toString("utf8") : "";
  builtAt = at;
}

/** Whether there is a built site to serve (in development Vite serves it instead). */
export const hasSite = () => {
  load();
  return !!index;
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const cut = (s: string, n: number) => ([...s].length > n ? `${[...s].slice(0, n - 1).join("").trimEnd()}…` : s);

/** $4.2K, $1.31M: as on the cards. */
export function usd(v: number): string {
  if (!(v > 0)) return "$0";
  for (const [n, s] of [
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "K"],
  ] as const)
    if (v >= n) return `$${(v / n).toFixed(v / n >= 100 ? 0 : v / n >= 10 ? 1 : 2)}${s}`;
  return `$${v.toFixed(v >= 1 ? 0 : 2)}`;
}

interface Head {
  title: string;
  about: string;
  image: string;
}
const HOME: Head = {
  title: "XLaunch: launch a token on X Layer",
  about: "Launch a token on X Layer in one transaction. Uniswap V3 liquidity locked at launch, priced in OKB, USDC or a tokenized stock, trading fees shared with the creator, and a post-quantum signature on every launch.",
  image: "/brand/og.jpg",
};
const PAGES: Record<string, Partial<Head>> = {
  "/tokens": { title: "Tokens on X Layer · XLaunch", about: "Every token launched on XLaunch, live: price, volume, holders and how far each one is from graduation." },
  "/create": { title: "Launch a token · XLaunch" },
  "/quantum": { title: "Post-quantum signatures · XLaunch", about: "Every launch carries an ML-DSA-65 signature. Check any token's signature in your browser and through X Layer's own verifier." },
  "/docs": { title: "Docs · XLaunch", about: "How launching, trading, fees, dividends and graduation work on XLaunch, and every contract behind it." },
  "/leaders": { title: "Top traders · XLaunch", about: "The best traders on XLaunch by profit and by volume." },
  "/calls": { title: "Calls · XLaunch", about: "What holders say about the tokens they hold, and how those calls turned out." },
  "/claim": { title: "Creator fees · XLaunch" },
  "/terms": { title: "Terms · XLaunch" },
  "/privacy": { title: "Privacy · XLaunch" },
};

/** The site's own pages (src/App.tsx). Anything else gets the page that says so, with the status search engines need. */
const ROUTES = /^\/(?:|tokens|explore|create|launch|leaders|traders|calls|quantum|claim|docs|terms|privacy|token\/[^/]+(?:\/fees)?|profile(?:\/[^/]+)?|u\/[^/]+)\/?$/;

function headFor(path: string): Head {
  const token = /^\/token\/(0x[0-9a-fA-F]{40})(?:\/|$)/.exec(path);
  if (token) {
    const t = tokenByAddress(token[1].toLowerCase());
    if (!t) return { ...HOME, title: "Token · XLaunch" };
    const cap = t.price * SUPPLY * coinUsd();
    const facts = [
      cap > 0 ? `Market cap ${usd(cap)}` : "",
      `paired with ${quoteOr(t.quote).symbol}`,
      t.kind === "tax" ? `pays dividends in ${quoteOr(t.quote).symbol}` : "on X Layer, liquidity locked at launch",
    ].filter(Boolean);
    const story = t.description ? ` ${cut(t.description.replace(/\s+/g, " "), 140)}` : "";
    return { title: `${t.name} ($${t.symbol}) · XLaunch`, about: `${facts.join(", ")}.${story}`, image: `/og/${t.address}.png` };
  }
  const user = /^\/(?:profile|u)\/([^/]{1,80})/.exec(path);
  if (user) {
    const a = norm(user[1]);
    const name = (a && profileOf(a)?.name) || (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "Profile");
    return { ...HOME, title: `${name} · XLaunch` };
  }
  return { ...HOME, ...PAGES[path.replace(/\/+$/, "") || "/"] };
}

function html(path: string): string {
  const h = headFor(path);
  const url = CONFIG.site + (path === "/" ? "/" : encodeURI(decodeURI(path)).replace(/\/+$/, ""));
  const image = CONFIG.site + h.image;
  const tags = [
    `<title>${esc(h.title)}</title>`,
    `<meta name="description" content="${esc(h.about)}" />`,
    `<link rel="canonical" href="${esc(url)}" />`,
    `<meta property="og:site_name" content="XLaunch" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    `<meta property="og:title" content="${esc(h.title)}" />`,
    `<meta property="og:description" content="${esc(h.about)}" />`,
    `<meta property="og:image" content="${esc(image)}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${esc(h.title)}" />`,
    `<meta name="twitter:description" content="${esc(h.about)}" />`,
    `<meta name="twitter:image" content="${esc(image)}" />`,
  ].join("\n    ");
  // A function: "$" in a coin's name must not be read as a replacement pattern.
  return index.replace(/<!--head-->[\s\S]*?<!--\/head-->/, () => tags);
}

function sitemap(): string {
  const tokens = all<{ address: string; last_trade_at: number; created_at: number }>("SELECT address, last_trade_at, created_at FROM tokens WHERE hidden = 0 ORDER BY created_at DESC LIMIT 20000");
  const day = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
  const urls = [
    ...["/", "/tokens", "/create", "/quantum", "/docs", "/leaders", "/calls"].map((p) => `<url><loc>${CONFIG.site}${p}</loc></url>`),
    ...tokens.map((t) => `<url><loc>${CONFIG.site}/token/${t.address}</loc><lastmod>${day(Math.max(t.last_trade_at, t.created_at))}</lastmod></url>`),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}

const SAFE = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
};
/** A copy on another address (devtest) shows the same tokens: search engines should list the real site only. */
const COPY = new URL(CONFIG.site).hostname.replace(/^www\./, "") !== DOMAIN;
const PAGE_HEADERS = {
  ...SAFE,
  ...(COPY && { "x-robots-tag": "noindex" }),
  "content-type": TYPES[".html"],
  "cache-control": "no-cache",
  // Nobody frames a page that asks for wallet signatures.
  "content-security-policy": "frame-ancestors 'self'; base-uri 'self'; object-src 'none'",
};

async function reply(req: IncomingMessage, res: ServerResponse, f: File, headers: Record<string, string>, status = 200) {
  if (status === 200 && req.headers["if-none-match"]?.includes(f.etag.slice(1, -1))) {
    res.writeHead(304, { ...headers, etag: f.etag }).end();
    return;
  }
  // Safari plays a video only from a server that hands it out in parts.
  const part = status === 200 && !f.squeeze && (!req.headers["if-range"] || req.headers["if-range"] === f.etag) && /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ""));
  if (part && (part[1] || part[2])) {
    const size = f.data.length;
    const from = part[1] ? Number(part[1]) : Math.max(0, size - Number(part[2]));
    const to = part[1] && part[2] ? Math.min(Number(part[2]), size - 1) : size - 1;
    if (from > to) {
      res.writeHead(416, { ...SAFE, "content-range": `bytes */${size}` }).end();
      return;
    }
    res.writeHead(206, { ...headers, etag: f.etag, "accept-ranges": "bytes", "content-range": `bytes ${from}-${to}/${size}`, "content-length": String(to - from + 1) });
    res.end(req.method === "HEAD" ? undefined : f.data.subarray(from, to + 1));
    return;
  }
  const accepts = String(req.headers["accept-encoding"] ?? "");
  let body = f.data;
  let encoding = "";
  if (f.squeeze && /\bbr\b/.test(accepts)) {
    body = await (f.br ??= br(f.data, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } }));
    encoding = "br";
  } else if (f.squeeze && /\bgzip\b/.test(accepts)) {
    body = await (f.gz ??= gz(f.data));
    encoding = "gzip";
  }
  res.writeHead(status, {
    ...headers,
    etag: encoding ? `W/${f.etag}` : f.etag,
    "content-length": String(body.length),
    ...(encoding ? { "content-encoding": encoding } : {}),
    ...(f.squeeze ? { vary: "accept-encoding" } : { "accept-ranges": "bytes" }),
  });
  res.end(req.method === "HEAD" ? undefined : body);
}

/** A page or a file of the site; false when there is nothing at this path. */
export async function serveSite(path: string, req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const og = /^\/og\/(0x[0-9a-fA-F]{40})\.png$/.exec(path);
  if (og) {
    const png = await card(og[1].toLowerCase());
    if (!png) return false;
    res.writeHead(200, { ...SAFE, "content-type": "image/png", "content-length": String(png.length), "cache-control": "public, max-age=300" });
    res.end(req.method === "HEAD" ? undefined : png);
    return true;
  }
  if (path === "/robots.txt") {
    const data = Buffer.from(`User-agent: *\nAllow: /\n\nSitemap: ${CONFIG.site}/sitemap.xml\n`);
    await reply(req, res, { data, type: "text/plain; charset=utf-8", etag: tagOf(data), squeeze: false }, { ...SAFE, "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" });
    return true;
  }
  if (path === "/sitemap.xml") {
    const data = Buffer.from(sitemap());
    await reply(req, res, { data, type: TYPES[".xml"], etag: tagOf(data), squeeze: true }, { ...SAFE, "content-type": TYPES[".xml"], "cache-control": "public, max-age=600" });
    return true;
  }
  load();
  if (!index) return false;
  let name = path;
  try {
    name = decodeURIComponent(path);
  } catch {
    return false;
  }
  const f = name === "/index.html" ? undefined : files.get(name);
  if (f) {
    // Built files carry their hash in their name; the rest may change with the next build.
    const cache = name.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "public, max-age=3600";
    await reply(req, res, f, { ...SAFE, "content-type": f.type, "cache-control": cache });
    return true;
  }
  // A missing file is a 404, not a page: a page here would be cached as a script.
  if (name.startsWith("/assets/") || /\.[a-z0-9]{2,5}$/i.test(name)) return false;
  const data = Buffer.from(html(path));
  await reply(req, res, { data, type: TYPES[".html"], etag: tagOf(data), squeeze: true }, PAGE_HEADERS, ROUTES.test(path) ? 200 : 404);
  return true;
}

