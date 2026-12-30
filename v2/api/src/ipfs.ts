// Coin images and metadata from IPFS. The server fetches each file once from the gateways, keeps it on disk (a CID's
// bytes never change, so nothing here goes stale), and serves small WebP copies at /img/<cid>?w=96|480, about the size
// the site draws them. When every gateway refuses the server, the browser is sent to the public one instead: gateways
// that turn away servers still answer people.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { readFile, rename } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import sharp from "sharp";
import { CONFIG } from "./config.ts";

/** "<cid>" or "<cid>/<file>", as metadata writes them after ipfs://. */
export const CID = /^[A-Za-z0-9]{40,80}(\/[A-Za-z0-9._ -]{1,100})?$/;
const MAX_IMAGE = 8 * 1024 * 1024;
const MAX_PIXELS = 40_000_000;
/** A list avatar, and a card on a 2x screen. */
const WIDTHS = [96, 480];
sharp.concurrency(1);

/** "ipfs://<cid>", "https://<gateway>/ipfs/<cid>" or a bare CID, as "<cid>"; null for anything else. */
export function cidOf(uri: string): string | null {
  const s = uri.trim();
  const m = /^ipfs:\/\/(?:ipfs\/)?([^?#]+)/i.exec(s) ?? /^https?:\/\/[^/]+\/ipfs\/([^?#]+)/i.exec(s);
  let path = m ? m[1] : s;
  try {
    path = decodeURIComponent(path);
  } catch {
    return null;
  }
  path = path.replace(/\/+$/, "");
  return CID.test(path) && !path.includes("..") ? path : null;
}

async function readCapped(r: Response, max: number): Promise<Buffer> {
  if (Number(r.headers.get("content-length") ?? 0) > max) throw new Error("too large");
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) {
    size += c.length;
    if (size > max) throw new Error("too large");
    parts.push(c);
  }
  return Buffer.concat(parts);
}

/** When a gateway refused the server (403, 429), until when it is left alone. */
const restUntil = new Map<string, number>();
/** The file behind a CID, from the first gateway that has it. */
export async function fetchCid(cid: string, max: number): Promise<Buffer> {
  let why = "no gateway";
  for (const g of CONFIG.gateways) {
    if ((restUntil.get(g) ?? 0) > Date.now()) continue;
    try {
      const r = await fetch(`${g}/${cid.split("/").map(encodeURIComponent).join("/")}`, { redirect: "follow", signal: AbortSignal.timeout(12_000) });
      // a page instead of the file: a gateway's "not found" or a check for people
      const page = r.ok && /^text\/html/i.test(r.headers.get("content-type") ?? "");
      if (r.ok && !page) return await readCapped(r, max);
      why = `${new URL(g).host} answered ${page ? "with a page" : r.status}`;
      if (r.status === 403 || r.status === 429) restUntil.set(g, Date.now() + 5 * 60_000);
      void r.body?.cancel();
    } catch (e) {
      why = `${new URL(g).host}: ${(e as Error).message}`;
      if (why.endsWith("too large")) break;
    }
  }
  throw new Error(`ipfs ${cid}: ${why}`);
}

const fileOf = (cid: string, kind: string) => `${CONFIG.imageDir}/${createHash("sha256").update(cid).digest("hex").slice(0, 40)}.${kind}`;
async function store(file: string, data: Buffer) {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  writeFileSync(tmp, data);
  await rename(tmp, file);
}

/** What kind of image these bytes are, or null when they are none a browser should be handed. */
export function imageType(b: Buffer): string | null {
  if (b.length > 8 && b[0] === 0x89 && b.toString("latin1", 1, 4) === "PNG") return "image/png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 6 && b.toString("latin1", 0, 4) === "GIF8") return "image/gif";
  if (b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  if (b.length > 12 && b.toString("latin1", 4, 8) === "ftyp" && /avif|avis/.test(b.toString("latin1", 8, 12))) return "image/avif";
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(b.toString("utf8", 0, 2000))) return "image/svg+xml";
  return null;
}

/** The original image, from disk or the gateways. */
async function original(cid: string): Promise<Buffer> {
  const file = fileOf(cid, "raw");
  if (existsSync(file)) return readFile(file);
  const data = await fetchCid(cid, MAX_IMAGE);
  if (!imageType(data)) throw new Error(`ipfs ${cid}: not an image`);
  await store(file, data);
  return data;
}

/** Keeps an image we just pinned, so its coin has a picture before any gateway has heard of it. */
export const keepImage = (cid: string, data: Buffer) => (imageType(data) ? store(fileOf(cid, "raw"), data) : Promise.resolve());

/** A metadata file, byte for byte as the launch points at it: from disk or the gateways. */
export async function metadata(cid: string): Promise<Buffer> {
  const file = fileOf(cid, "json");
  if (existsSync(file)) return readFile(file);
  const data = await fetchCid(cid, 256 * 1024);
  JSON.parse(data.toString("utf8"));
  await store(file, data);
  return data;
}
/** Keeps a metadata file we just pinned: its launch shows at once, whatever the gateways know. */
export const keepMetadata = (cid: string, data: Buffer) => store(fileOf(cid, "json"), data);

/** The bytes of an image as the tokens table names it (/img/<cid> or /uploads/<file>), or null. */
export async function cachedImage(url: string): Promise<Buffer | null> {
  if (url.startsWith("/img/")) return (await shrink(decodeURIComponent(url.slice(5)), WIDTHS[1])).data;
  if (/^\/uploads\/[0-9a-f]{32}\.[a-z]+$/.test(url)) return readFile(`${CONFIG.uploadDir}/${url.slice(9)}`);
  return null;
}

interface Made {
  data: Buffer;
  type: string;
}
/** An image at one of WIDTHS. Animations stay whole on cards and stand still as avatars. */
async function shrink(cid: string, width: number): Promise<Made> {
  const file = fileOf(cid, `${width}.webp`);
  if (existsSync(file)) return { data: await readFile(file), type: "image/webp" };
  const source = await original(cid);
  const type = imageType(source)!;
  const pages = (await sharp(source, { limitInputPixels: MAX_PIXELS }).metadata()).pages ?? 1;
  if (pages > 1 && width > 96) return { data: source, type };
  const small = await sharp(source, { limitInputPixels: MAX_PIXELS }).rotate().resize({ width, withoutEnlargement: type !== "image/svg+xml" }).webp({ quality: 80 }).toBuffer();
  if (small.length >= source.length && type !== "image/svg+xml") return { data: source, type };
  await store(file, small);
  return { data: small, type: "image/webp" };
}

const inflight = new Map<string, Promise<Made>>();
/** Images being made at once: resizing is CPU work, and one process serves everything. */
let running = 0;
const queue: (() => void)[] = [];
async function slot<T>(job: () => Promise<T>): Promise<T> {
  if (running >= 6) await new Promise<void>((go) => queue.push(go));
  running++;
  try {
    return await job();
  } finally {
    running--;
    queue.shift()?.();
  }
}
/** CIDs that failed a moment ago: not asked for again on every card view. */
const failed = new Map<string, number>();

/** GET /img/<cid>?w=. */
export async function serveImage(path: string, width: number, req: IncomingMessage, res: ServerResponse): Promise<void> {
  let cid = "";
  try {
    cid = decodeURIComponent(path);
  } catch {}
  if (!CID.test(cid) || cid.includes("..")) {
    res.writeHead(400, { "content-type": "text/plain" }).end("bad cid");
    return;
  }
  const w = WIDTHS.find((x) => x === width) ?? WIDTHS[1];
  const key = `${cid}@${w}`;
  try {
    if ((failed.get(cid) ?? 0) > Date.now()) throw new Error("failed a moment ago");
    let job = inflight.get(key);
    if (!job) inflight.set(key, (job = slot(() => shrink(cid, w)).finally(() => inflight.delete(key))));
    const { data, type } = await job;
    res.writeHead(200, {
      "content-type": type,
      "content-length": data.length,
      "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    });
    res.end(req.method === "HEAD" ? undefined : data);
  } catch {
    if (!failed.has(cid) || failed.get(cid)! < Date.now()) failed.set(cid, Date.now() + 60_000);
    if (failed.size > 5000) failed.clear();
    toGateway(cid, res);
  }
}

const toGateway = (cid: string, res: ServerResponse) =>
  void res.writeHead(302, { location: `${CONFIG.publicGateway}/${cid.split("/").map(encodeURIComponent).join("/")}`, "cache-control": "public, max-age=120" }).end();

/** GET /ipfs/<cid>, the previous site's address of a file. In production nginx answers it from its cache. */
export function sendToGateway(path: string, res: ServerResponse) {
  const cid = cidOf(path);
  if (cid) return toGateway(cid, res);
  res.writeHead(400, { "content-type": "text/plain" }).end("bad cid");
}

/** Keeps the cache under IMAGE_QUOTA_MB: the files fetched longest ago go first. */
function trim() {
  const files = readdirSync(CONFIG.imageDir)
    .map((f) => `${CONFIG.imageDir}/${f}`)
    .flatMap((f) => {
      try {
        const s = statSync(f);
        return [{ f, size: s.size, at: s.mtimeMs }];
      } catch {
        return [];
      }
    });
  let total = files.reduce((n, x) => n + x.size, 0);
  const max = CONFIG.imageQuotaMb * 1024 * 1024;
  for (const x of files.sort((a, b) => a.at - b.at)) {
    if (total <= max && !(x.f.endsWith(".tmp") && Date.now() - x.at > 3600_000)) continue;
    try {
      unlinkSync(x.f);
      total -= x.size;
    } catch {}
  }
}
setInterval(trim, 3600_000).unref();
