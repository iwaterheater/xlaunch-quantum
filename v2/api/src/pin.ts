// Where a launch's image and metadata go before the transaction: IPFS, through Filebase.
//
//   POST /api/ipfs/image   the picture (a form with "file"), sent while the creator is still typing
//   POST /api/ipfs         the rest as JSON: signed with the launchpad's quantum key (quantum.ts), pinned, and
//                          answered with the URI the launch stores on chain, and with the permit the upgradeable
//                          factories ask for (src/lib/chain/permit.ts)
//   GET  /api/ipfs         how large an image may be, and whether this server can pin at all
//
// Neither needs a sign-in: the signature names the address the token will have, and only its creator's wallet can
// launch there.
import { findQuote } from "../../src/config/quotes.ts";
import { tokenAddress } from "../../src/lib/chain/launch.ts";
import { dividendDigest, MIN_DIVIDEND_BALANCE, PERMIT_S, poolDigest, SWAP_THRESHOLD, type LaunchPermit } from "../../src/lib/chain/permit.ts";
import { PERMITS, ZERO, type Hex } from "../../src/config/contracts.ts";
import { cleanLink } from "../../src/lib/links.ts";
import { fingerprintOf, fromBase64, permitText, PQ_ALG, PQ_KEY_BYTES, vaultAddressOf, type PermitFacts, type QuantumBlock, type QuantumSignature } from "../../src/lib/pq/statement.ts";
import { ourOrigin, CONFIG } from "./config.ts";
import { Buckets, clientIp, rateKey } from "./guard.ts";
import { addr, HttpError, readBody, route, tooMany, type Req } from "./http.ts";
import { cidOf, imageType, keepImage, keepMetadata } from "./ipfs.ts";
import { FINGERPRINT, signDigest, signPermit, verifies } from "./quantum.ts";
import { settings } from "./settings.ts";
import { now } from "./views.ts";

const MAX_IMAGE = 4 * 1024 * 1024;
/** Without pinning the image travels inside the launch transaction, and gas is paid for every byte of it. */
const MAX_INLINE = 24 * 1024;
const inline = () => !CONFIG.filebase.auth && CONFIG.inlineMetadata;
const maxBytes = () => (inline() ? MAX_INLINE : MAX_IMAGE);

const images = new Buckets(12, 10 * 60_000);
const launches = new Buckets(8, 10 * 60_000);

/** Checks what both routes need: a page of ours, storage set up, and not too many already. */
function admit(r: Req, limit: Buckets) {
  if (!ourOrigin(r.headers.origin)) throw new HttpError(403, "uploads are only accepted from the site", "origin");
  if (!CONFIG.filebase.auth && !inline()) throw new HttpError(503, "image storage is not set up on this server", "pinning");
  const wait = limit.hit(rateKey(clientIp(r.raw)));
  if (wait) throw tooMany(wait, "too many uploads, wait a few minutes and try again");
}

async function pin(data: Buffer, type: string, name: string): Promise<string> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(data)], { type }), name);
  const r = await fetch(`${CONFIG.filebase.url}/api/v0/add?cid-version=1&pin=true`, {
    method: "POST",
    headers: { authorization: `Bearer ${CONFIG.filebase.auth}` },
    body: form,
    signal: AbortSignal.timeout(30_000),
  }).catch((e: Error) => {
    console.error("pinning:", e.message);
    throw new HttpError(502, "the file could not be stored, try again", "pinning");
  });
  const j = r.ok ? ((await r.json().catch(() => ({}))) as { Hash?: string; cid?: string }) : {};
  const cid = j.Hash ?? j.cid;
  if (!cid) {
    console.error(`pinning: Filebase answered ${r.status}`);
    throw new HttpError(502, "the file could not be stored, try again", "pinning");
  }
  return cid;
}

route("GET", "/api/ipfs", () => ({ maxBytes: maxBytes(), pinning: CONFIG.filebase.auth ? "filebase" : inline() ? "inline" : "off" }));

route("POST", "/api/ipfs/image", async (r) => {
  admit(r, images);
  const type = r.headers["content-type"] ?? "";
  if (!type.startsWith("multipart/form-data")) throw new HttpError(400, "send a form with the image");
  let form: FormData;
  try {
    const body = await readBody(r.raw, MAX_IMAGE + 64 * 1024);
    form = await new Response(new Uint8Array(body), { headers: { "content-type": type } }).formData();
  } catch (e) {
    throw e instanceof HttpError ? e : new HttpError(400, "bad form");
  }
  const file = form.get("file");
  if (!(file instanceof Blob) || !file.size) throw new HttpError(400, "add an image for the token", "image");
  if (file.size > maxBytes()) throw new HttpError(413, inline() ? "the image must be under 24 KB on this server" : "the image must be under 4 MB", "size");
  const data = Buffer.from(await file.arrayBuffer());
  const kind = imageType(data);
  if (!kind || kind === "image/svg+xml") throw new HttpError(415, "only PNG, JPG, GIF, WEBP or AVIF", "type");
  if (inline()) return { image: `data:${kind};base64,${data.toString("base64")}` };
  const cid = await pin(data, kind, `logo.${kind.slice(6)}`);
  await keepImage(cid, data).catch(() => {});
  return { image: `ipfs://${cid}` };
});

const text = (v: unknown, max: number) => (typeof v === "string" ? [...v.trim()].slice(0, max).join("") : "");
const bps = (v: unknown, max: number, what: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > max) throw new HttpError(400, `bad ${what}`, "tax");
  return n;
};

/** The facts of a launch out of a request, checked and written the one way both signatures expect. */
function facts(b: Record<string, unknown>): PermitFacts {
  const kind = b.kind === "tax" ? "tax" : b.kind === "v3" ? "v3" : null;
  if (!kind) throw new HttpError(400, "bad kind");
  const creator = addr(b.creator);
  const pair = addr(b.pair);
  if (!findQuote(pair)) throw new HttpError(400, "unknown pair", "pair");
  if (typeof b.salt !== "string" || !/^0x[0-9a-f]{64}$/i.test(b.salt)) throw new HttpError(400, "bad salt");
  const name = text(b.name, 64);
  const symbol = text(b.symbol, 32);
  if (!name || !symbol) throw new HttpError(400, "the token needs a name and a ticker", "name");
  const image = typeof b.image === "string" ? b.image : "";
  if (inline() ? !/^data:image\/(png|jpeg|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/.test(image) : !image.startsWith("ipfs://") || !cidOf(image)) throw new HttpError(400, "add an image for the token", "image");
  const t = b.tax as Record<string, unknown> | undefined;
  let tax: PermitFacts["tax"];
  if (kind === "tax") {
    if (!t || typeof t !== "object") throw new HttpError(400, "bad fees", "tax");
    tax = { buy: bps(t.buy, 500, "buy fee"), sell: bps(t.sell, 500, "sell fee"), dividend: bps(t.dividend, 10_000, "split"), creator: bps(t.creator, 10_000, "split"), burn: bps(t.burn, 10_000, "split") };
    if (tax.dividend + tax.creator + tax.burn !== 10_000) throw new HttpError(400, "the split has to add up to 100%", "tax");
  }
  const issued = b.issued === undefined ? now() : Number(b.issued);
  if (!Number.isInteger(issued) || Math.abs(issued - now()) > 15 * 60) throw new HttpError(400, "your clock is off: check the time on your device", "clock");
  return {
    token: tokenAddress(kind, creator, b.salt.toLowerCase()),
    creator,
    kind,
    pair,
    name,
    symbol,
    image,
    description: text(b.description, 1000),
    twitter: cleanLink(b.twitter, "twitter"),
    telegram: cleanLink(b.telegram, "telegram"),
    website: cleanLink(b.website, "website"),
    tax,
    issued,
  };
}

/** The permit the factory checks: for this launch, this link and nothing else. */
function permitFor(f: PermitFacts, metadataURI: string, b: Record<string, unknown>): LaunchPermit | undefined {
  if (!PERMITS) return undefined;
  const configId = Number(b.config);
  if (!Number.isInteger(configId) || configId < 0 || configId > 9_999) throw new HttpError(400, "bad pair", "pair");
  const deadline = now() + PERMIT_S;
  // the factory reads the pair of `configId` itself: a config of another pair makes it refuse the signature
  const l = { token: f.token as Hex, creator: f.creator as Hex, pair: f.pair as Hex, configId: BigInt(configId), deadline };
  const p = { name: f.name, symbol: f.symbol, metadataURI };
  const digest = f.tax
    ? dividendDigest(l, {
        ...p,
        buyTaxBps: f.tax.buy,
        sellTaxBps: f.tax.sell,
        dividendBps: f.tax.dividend,
        creatorBps: f.tax.creator,
        burnBps: f.tax.burn,
        minDividendBalance: MIN_DIVIDEND_BALANCE,
        swapThreshold: SWAP_THRESHOLD,
      })
    : poolDigest(l, { ...p, rewardRecipient: b.feeTo ? (addr(b.feeTo) as Hex) : ZERO });
  return { key: FINGERPRINT, deadline, sig: signDigest(digest) };
}

route("POST", "/api/ipfs", async (r) => {
  if (PERMITS && settings.keyListed === false) throw new HttpError(503, "the launchpad's signing key is not on the list in X Layer", "paused");
  admit(r, launches);
  const b = await r.json();
  const f = facts(b);
  const own = b.quantum as Partial<QuantumSignature> | undefined;
  if (own) {
    const key = fromBase64(own.key, PQ_KEY_BYTES);
    if (!key) throw new HttpError(400, "bad quantum key", "quantum");
    f.creatorKey = fingerprintOf(key);
    // A Quantum Launch: the vault goes into the text both keys sign, so it has to be the one made for this very key, and
    // the fees have to go there. What the factory then checks on chain covers the same address.
    if (b.vault) {
      f.vault = addr(b.vault);
      if (f.kind !== "v3") throw new HttpError(400, "a dividend token can't name a vault at launch", "quantum");
      if (f.vault !== vaultAddressOf(f.creatorKey as Hex) || f.vault !== addr(b.feeTo)) throw new HttpError(400, "that is not the vault of this key", "quantum");
      // the signatures would not be kept
      if (inline()) throw new HttpError(503, "a Quantum Launch needs file storage, which is not set up on this server", "pinning");
    }
    if (!verifies(own.key!, String(own.sig), permitText(f))) throw new HttpError(400, "the quantum signature does not match this launch", "quantum");
  } else if (b.vault) throw new HttpError(400, "a vault goes with the signature of its key", "quantum");
  const about: Record<string, unknown> = { name: f.name, symbol: f.symbol, description: f.description, image: f.image, twitter: f.twitter, telegram: f.telegram, website: f.website };
  // Written into the transaction itself, the signatures would cost more gas than the launch: they need pinning.
  if (inline()) {
    const metadataURI = `data:application/json;base64,${Buffer.from(JSON.stringify(about)).toString("base64")}`;
    return { metadataURI, token: f.token, signed: false, permit: permitFor(f, metadataURI, b) };
  }
  about.quantum = {
    v: 1,
    alg: PQ_ALG,
    issued: f.issued,
    platform: signPermit(f),
    ...(own ? { creator: { key: own.key!, sig: own.sig! } } : {}),
    ...(f.vault ? { vault: f.vault } : {}),
  } satisfies QuantumBlock;
  const data = Buffer.from(JSON.stringify(about));
  const cid = await pin(data, "application/json", "metadata.json");
  await keepMetadata(cid, data).catch(() => {});
  return { metadataURI: `ipfs://${cid}`, token: f.token, signed: true, permit: permitFor(f, `ipfs://${cid}`, b) };
});
