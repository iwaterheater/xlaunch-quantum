// What a launch says about its coin: image, story and links. The chain only stores where that JSON lives (ipfs:// or an
// inline data: URI), so it is read here once, checked, and kept in the tokens table. A coin whose metadata can't be
// reached yet is tried again later, less and less often.
import { createHash } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { cleanLink } from "../../src/lib/links.ts";
import { readBlock } from "../../src/lib/pq/statement.ts";
import { CONFIG } from "./config.ts";
import { all, run } from "./db.ts";
import { cidOf, imageType, metadata } from "./ipfs.ts";
import { permitMark } from "./quantum.ts";

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
const text = (v: unknown, max: number) => (typeof v === "string" ? [...v.trim()].slice(0, max).join("") : "");

/** The image as the site loads it: our copy of an IPFS file, or of one written into the metadata itself. */
function image(v: unknown): string {
  if (typeof v !== "string" || !v) return "";
  const m = /^data:image\/[a-z+.-]+;base64,([A-Za-z0-9+/=\s]+)$/i.exec(v);
  if (m) {
    const data = Buffer.from(m[1], "base64");
    const ext = EXT[imageType(data) ?? ""];
    if (!ext) return "";
    const name = `${createHash("sha256").update(data).digest("hex").slice(0, 32)}.${ext}`;
    if (!existsSync(`${CONFIG.uploadDir}/${name}`)) writeFileSync(`${CONFIG.uploadDir}/${name}`, data);
    return `/uploads/${name}`;
  }
  const cid = cidOf(v);
  return cid ? `/img/${cid.split("/").map(encodeURIComponent).join("/")}` : "";
}

/** The metadata JSON behind a URI. */
async function load(uri: string): Promise<Record<string, unknown>> {
  if (uri.startsWith("data:")) {
    const comma = uri.indexOf(",");
    const body = uri.slice(comma + 1);
    return JSON.parse(uri.slice(0, comma).includes(";base64") ? Buffer.from(body, "base64").toString("utf8") : decodeURIComponent(body));
  }
  const cid = cidOf(uri);
  if (!cid) throw new Error("not an ipfs uri");
  return JSON.parse((await metadata(cid)).toString("utf8"));
}

const listeners: ((token: string) => void)[] = [];
/** Called when a coin's image and links came in. */
export const onMeta = (l: (token: string) => void) => listeners.push(l);

async function resolve(t: { address: string; metadata_uri: string; meta_tries: number }) {
  try {
    const j = await load(t.metadata_uri);
    if (!j || typeof j !== "object") throw new Error("not an object");
    run(
      "UPDATE tokens SET meta_state = 1, image = ?, description = ?, twitter = ?, telegram = ?, website = ?, quantum = ? WHERE address = ?",
      image(j.image), text(j.description, 1000), cleanLink(j.twitter, "twitter"), cleanLink(j.telegram, "telegram"), cleanLink(j.website, "website"), readBlock(j) ? -1 : 0, t.address,
    );
    for (const l of listeners) l(t.address);
  } catch (e) {
    const tries = t.meta_tries + 1;
    const wait = Math.min(6 * 3600, 15 * 2 ** Math.min(tries, 11));
    run("UPDATE tokens SET meta_tries = ?, meta_next = ? WHERE address = ?", tries, Math.floor(Date.now() / 1000) + wait, t.address);
    if (tries === 1 || tries % 10 === 0) console.warn(`metadata of ${t.address}: ${(e as Error).message.slice(0, 160)} (try ${tries})`);
  }
}

/** Checks the signatures of tokens that came in with some. A dividend token's rates are part of what was signed, so it
 *  waits until they are read from its contract. */
async function checkSignatures(): Promise<number> {
  const due = all<{ address: string; metadata_uri: string }>("SELECT address, metadata_uri FROM tokens WHERE quantum = -1 AND (kind = 'v3' OR facts = 1) LIMIT 8");
  for (const t of due) {
    try {
      const { mark, vault } = permitMark(t.address, await load(t.metadata_uri));
      run("UPDATE tokens SET quantum = ?, vault = ? WHERE address = ?", mark, vault, t.address);
      for (const l of listeners) l(t.address);
    } catch (e) {
      // the file fell out of the disk cache and no gateway has it right now: later
      console.warn(`signature of ${t.address}: ${(e as Error).message.slice(0, 160)}`);
      return 0;
    }
  }
  return due.length;
}

export function startMeta() {
  const loop = async () => {
    const due = all<{ address: string; metadata_uri: string; meta_tries: number }>(
      "SELECT address, metadata_uri, meta_tries FROM tokens WHERE meta_state = 0 AND metadata_uri != '' AND meta_next <= ? ORDER BY meta_tries, created_at DESC LIMIT 8",
      Math.floor(Date.now() / 1000),
    );
    await Promise.all(due.map(resolve));
    const checked = await checkSignatures();
    setTimeout(loop, due.length || checked ? 300 : 2000);
  };
  void loop();
}
