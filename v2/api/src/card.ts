// The picture that comes with a coin's link on X, Telegram or Discord: 1200 by 630, drawn as SVG and rendered by sharp
// (its text needs Inter and a CJK font on the machine: see the Dockerfile). The market cap on it is the one right now,
// so a card is kept for a minute only.
import { SUPPLY } from "../../src/config/contracts.ts";
import { quoteOr } from "../../src/config/quotes.ts";
import { readFileSync, existsSync } from "node:fs";
import sharp from "sharp";
import { CONFIG } from "./config.ts";
import { cachedImage } from "./ipfs.ts";
import { usd } from "./page.ts";
import { coinUsd } from "./price.ts";
import { tokenByAddress, tokenStats, type TokenRow } from "./views.ts";

const LIME = "#a4de20";
const INK = "#f8f9f8";
const MUTED = "#8a8c88";
const FONT = "Inter, 'Noto Sans CJK SC', 'WenQuanYi Micro Hei', 'Noto Color Emoji', sans-serif";

const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** A rough width in em: enough to pick a size that fits. */
const width = (s: string) => [...s].reduce((n, c) => n + (/[\u1100-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]|\p{Extended_Pictographic}/u.test(c) ? 1.05 : /[mwMW@%]/.test(c) ? 0.9 : /[iljtf.,'|! ]/.test(c) ? 0.32 : /[A-Z0-9]/.test(c) ? 0.68 : 0.58), 0);
const clip = (s: string, em: number) => {
  let out = "";
  for (const c of s) {
    if (width(out + c) > em) return `${out.trimEnd()}…`;
    out += c;
  }
  return out;
};

async function draw(t: TokenRow): Promise<Buffer> {
  const q = quoteOr(t.quote);
  const cap = t.price * SUPPLY * coinUsd();
  const st = tokenStats().get(t.address);
  const BOX = 610; // px for the text column
  const size = Math.max(46, Math.min(84, Math.floor(BOX / Math.max(1, width(t.name)))));
  const name = clip(t.name, BOX / size);
  const chip = [q.symbol, t.kind === "tax" ? `Dividends in ${q.symbol}` : "Uniswap V3", t.graduated ? "Graduated" : ""].filter(Boolean).join("   ·   ");
  const facts = [
    ["24h volume", usd((st?.volume24h ?? 0) * coinUsd())],
    ["Holders", (st?.holders ?? 0).toLocaleString("en-US")],
    ["Trades", (st?.trades ?? 0).toLocaleString("en-US")],
  ];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <radialGradient id="g" cx="0" cy="0.35" r="0.9"><stop offset="0" stop-color="${LIME}" stop-opacity=".22"/><stop offset=".5" stop-color="${LIME}" stop-opacity=".05"/><stop offset="1" stop-color="${LIME}" stop-opacity="0"/></radialGradient>
    <linearGradient id="m" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#303332"/><stop offset=".45" stop-color="#151716"/><stop offset=".7" stop-color="#212423"/><stop offset="1" stop-color="#0d0f0f"/></linearGradient>
    <pattern id="d" width="24" height="24" patternUnits="userSpaceOnUse"><rect x="10" y="10" width="4" height="4" fill="#fff" opacity=".05"/></pattern>
  </defs>
  <rect width="1200" height="630" fill="#0a0a0a"/><rect width="1200" height="630" fill="url(#d)"/><rect width="1200" height="630" fill="url(#g)"/>
  <rect x="40" y="40" width="1120" height="550" rx="28" fill="url(#m)" stroke="#4b4f4d"/>
  <g font-family="${FONT}" fill="${INK}">
    <text x="92" y="${128}" font-size="26" font-weight="600" fill="${MUTED}">${esc(chip)}</text>
    <text x="90" y="${158 + size}" font-size="${size}" font-weight="800" letter-spacing="${(-size * 0.03).toFixed(1)}">${esc(name)}</text>
    <text x="92" y="${206 + size}" font-size="36" font-weight="600" fill="${LIME}">$${esc(clip(t.symbol, 14))}</text>
    <text x="92" y="380" font-size="24" fill="${MUTED}">Market cap</text>
    <text x="90" y="452" font-size="76" font-weight="800" letter-spacing="-2.6">${cap > 0 ? esc(usd(cap)) : "Just launched"}</text>
    ${facts.map(([k, v], i) => `<text x="${92 + i * 190}" y="508" font-size="20" fill="${MUTED}">${k}</text><text x="${92 + i * 190}" y="540" font-size="26" font-weight="700">${v}</text>`).join("")}
  </g>
  <rect x="736" y="99" width="372" height="372" rx="30" fill="#1b1d1c" stroke="#4b4f4d"/>
  <text x="922" y="312" font-family="${FONT}" font-size="104" font-weight="800" text-anchor="middle" fill="#3f4341">${esc([...t.symbol].slice(0, 3).join("").toUpperCase())}</text>
  <text x="1108" y="538" font-family="${FONT}" font-size="34" font-weight="800" letter-spacing="-1" text-anchor="end" fill="${INK}">X<tspan fill="${LIME}">Launch</tspan></text>
</svg>`;
  const layers: sharp.OverlayOptions[] = [];
  const logo = await cachedImage(t.image).catch(() => null);
  if (logo) {
    const R = 370;
    const mask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${R}" height="${R}"><rect width="${R}" height="${R}" rx="29"/></svg>`);
    layers.push({ input: await sharp(logo).resize(R, R, { fit: "cover" }).composite([{ input: mask, blend: "dest-in" }]).png().toBuffer(), left: 737, top: 100 });
  }
  const mark = `${CONFIG.staticDir}/brand/mark-128.png`;
  if (existsSync(mark)) layers.push({ input: await sharp(readFileSync(mark)).resize(44, 44).toBuffer(), left: 920, top: 502 });
  return sharp(Buffer.from(svg)).composite(layers).png({ compressionLevel: 8 }).toBuffer();
}

const cache = new Map<string, { at: number; png: Promise<Buffer> }>();
/** The card of a coin, or null when there is no such coin. */
export async function card(address: string): Promise<Buffer | null> {
  const t = tokenByAddress(address);
  if (!t) return null;
  let c = cache.get(address);
  if (!c || Date.now() - c.at > 60_000) {
    c = { at: Date.now(), png: draw(t) };
    c.png.catch(() => cache.delete(address));
    cache.set(address, c);
    if (cache.size > 200) cache.delete(cache.keys().next().value!);
  }
  return c.png;
}
