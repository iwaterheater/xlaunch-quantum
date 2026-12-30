import { apiGet } from "@/lib/api";
import { cleanLink } from "@/lib/links";
import type { Token } from "@/lib/types";

// Small helpers for the launch form: what can be typed, link and image checks, waiting for the new token.

export const NAME_MAX = 32;
export const SYMBOL_MAX = 10;
export const DESC_MAX = 500;
export const IMAGE_TYPES = "image/png,image/jpeg,image/gif,image/webp";

/** Length in characters (code points), so an emoji counts once. */
export const charLen = (s: string) => [...s].length;
export const clip = (s: string, n: number) => [...s].slice(0, n).join("");

/** A decimal typed into an amount box: accepts "1,5" as "1.5". Returns null to reject the keystroke. */
export function decimalInput(value: string, decimals?: number): string | null {
  const v = value.trim().replace(",", ".");
  const ok = decimals === undefined ? /^\d*\.?\d*$/.test(v) : new RegExp(`^\\d*\\.?\\d{0,${decimals}}$`).test(v);
  return ok ? v : null;
}

/** A percent typed with up to two decimals, or NaN when empty or malformed. */
export const percentOf = (v: string) => (/^\d*\.?\d{0,2}$/.test(v) && v !== "" && v !== "." ? Number(v) : NaN);
export const toBps = (pct: number) => Math.round(pct * 100);

/** The links as the token will carry them, plus which of the typed ones can't be used. */
export function checkLinks(raw: { twitter: string; telegram: string; website: string }) {
  const typed = { twitter: raw.twitter.trim(), telegram: raw.telegram.trim(), website: raw.website.trim() };
  const links = { twitter: cleanLink(typed.twitter, "twitter"), telegram: cleanLink(typed.telegram, "telegram"), website: cleanLink(typed.website, "website") };
  const handle = (v: string) => /^@?[A-Za-z0-9_]+$/.test(v);
  const bad = {
    // X handles are 1–15 characters, Telegram names 5–32
    twitter: !!typed.twitter && (!links.twitter || (handle(typed.twitter) && !/^@?\w{1,15}$/.test(typed.twitter))),
    telegram: !!typed.telegram && (!links.telegram || (handle(typed.telegram) && !/^@?\w{5,32}$/.test(typed.telegram))),
    website: !!typed.website && !links.website,
  };
  return { links, bad, ok: !bad.twitter && !bad.telegram && !bad.website };
}

/** True when the file's first bytes are a PNG, JPEG, GIF or WebP, whatever its name says. */
export async function isImage(file: File): Promise<boolean> {
  let b: Uint8Array;
  try {
    b = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  } catch {
    return false;
  }
  const at = (o: number, ...xs: number[]) => xs.every((x, i) => b[o + i] === x);
  return at(0, 137, 80, 78, 71, 13, 10, 26, 10) || at(0, 255, 216, 255) || at(0, 71, 73, 70, 56) || (at(0, 82, 73, 70, 70) && at(8, 87, 69, 66, 80));
}

/** Polls the API for the new token for up to 25 s: the indexer reads each block a moment after it is made. */
export async function waitForIndexed(address: string): Promise<Token | null> {
  const until = Date.now() + 25_000;
  while (Date.now() < until) {
    try {
      return await apiGet<Token>(`/api/tokens/${address}`, { cache: "no-store" });
    } catch {
      // not indexed yet
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return null;
}
