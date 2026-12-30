// Draws the site's icons from the mark (src/components/brand/mark-shape.ts):
//   node --experimental-strip-types scripts/brand.mjs
// Run it again only when the mark changes; the pictures are kept in public/.
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { MARK_COLORS, MARK_PATHS, MARK_VIEW } from "../src/components/brand/mark-shape.ts";

const sharp = createRequire(new URL("../api/", import.meta.url))("sharp"); // the backend's own copy
const out = fileURLToPath(new URL("../public/brand/", import.meta.url));
mkdirSync(out, { recursive: true });

const [x, y, w, h] = MARK_VIEW;
const body = MARK_PATHS.map(([part, d]) => `<path fill="${MARK_COLORS[part]}" d="${d}"/>`).join("");
/** The mark on nothing, or on a rounded dark tile with `pad` of air around it. */
const mark = (tile = false, pad = 0.14, r = 0.23) => {
  const p = tile ? w * pad : 0;
  const box = [x - p, y - p, w + 2 * p, h + 2 * p];
  const ground = tile
    ? `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#262928"/><stop offset=".5" stop-color="#121413"/><stop offset="1" stop-color="#0a0a0a"/></linearGradient></defs><rect x="${box[0]}" y="${box[1]}" width="${box[2]}" height="${box[3]}" rx="${box[2] * r}" fill="url(#g)"/>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.join(" ")}" width="1024" height="1024">${ground}${body}</svg>`;
};
const draw = (svg, size) => sharp(Buffer.from(svg)).resize(size, size).png({ compressionLevel: 9 });
const png = (svg, size, file) => draw(svg, size).toFile(out + file);

/** An .ico of PNG pictures, which every browser since 2007 reads. */
async function ico(sizes) {
  const pics = await Promise.all(sizes.map(([size, svg]) => draw(svg, size).toBuffer()));
  const head = Buffer.alloc(6 + 16 * pics.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pics.length, 4);
  let at = head.length;
  pics.forEach((p, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(sizes[i][0], e);
    head.writeUInt8(sizes[i][0], e + 1);
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(p.length, e + 8);
    head.writeUInt32LE(at, e + 12);
    at += p.length;
  });
  return Buffer.concat([head, ...pics]);
}

writeFileSync(out + "mark.svg", mark(true, 0.1));
await Promise.all([
  png(mark(true, 0.06), 16, "mark-16.png"),
  png(mark(true, 0.08), 32, "mark-32.png"),
  png(mark(true, 0.12), 192, "mark-192.png"),
  png(mark(true, 0.16, 0), 180, "mark-square-180.png"), // iOS rounds it itself
  png(mark(), 128, "mark-128.png"), // on nothing: the share cards put it beside the name
  png(mark(), 512, "mark-512.png"),
  // The previous site's addresses: wallets, search engines and token lists know the icon by them.
  png(mark(true, 0.16, 0), 400, "../icon.png"),
  png(mark(true, 0.16, 0), 400, "../favicon.png"),
  png(mark(true, 0.16, 0), 180, "../apple-icon.png"),
  png(mark(true, 0.16, 0), 512, "../rlogo.png"),
  png(mark(true, 0.16, 0), 512, "xlaunch-mark.png"),
]);
writeFileSync(out + "../favicon.ico", await ico([[16, mark(true, 0.06)], [32, mark(true, 0.08)], [48, mark(true, 0.1)]]));
console.log("icons written to public");
