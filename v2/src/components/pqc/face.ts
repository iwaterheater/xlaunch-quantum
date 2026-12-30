// Paints what a token's chip shows while the token is traded: its logo, and under it a band in the trade's colour with
// the side and the ticker. The engine lays the picture on the chip's top (x across, z down) and lights it as a display.

import { addrHash } from "@/lib/format";

export interface Face {
  /** The token's logo, or null while it loads or when it has none: the pixel figure of its address stands in. */
  logo: HTMLImageElement | null;
  address: string;
  /** "BUY" or "SELL", in the page's language. */
  word: string;
  symbol: string;
  buy: boolean;
  font: string;
}

export const BUY = "#a4de20";
export const SELL = "#ff5f45";
const DARK = "#0a0c07";

/** The picture in cv, which is square. Outside its rounded frame it is left clear, and the chip shows there. */
export function paintFace(cv: HTMLCanvasElement, f: Face) {
  const N = cv.width;
  const x = cv.getContext("2d")!;
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.globalAlpha = 1;
  x.clearRect(0, 0, N, N);
  x.save();
  const m = N * 0.045;
  x.beginPath();
  x.roundRect(m, m, N - 2 * m, N - 2 * m, N * 0.07);
  x.clip();
  x.fillStyle = DARK;
  x.fillRect(0, 0, N, N);

  const band = N * 0.57; // where the band starts
  const col = f.buy ? BUY : SELL;
  const im = f.logo;
  const size = N * 0.47;
  const lx = (N - size) / 2;
  const ly = m + (band - m - size) / 2;
  x.imageSmoothingQuality = "high";
  if (im) {
    // cut to a square, as everywhere on the site
    const s = Math.min(im.naturalWidth, im.naturalHeight);
    const cut = [(im.naturalWidth - s) / 2, (im.naturalHeight - s) / 2, s, s] as const;
    // behind it the same picture, blurred by way of a tiny copy
    const tiny = document.createElement("canvas");
    tiny.width = tiny.height = 6;
    tiny.getContext("2d")!.drawImage(im, ...cut, 0, 0, 6, 6);
    x.globalAlpha = 0.55;
    x.drawImage(tiny, 0, 0, 6, 6, 0, (band - N) / 2, N, N);
    x.globalAlpha = 1;
    x.save();
    x.beginPath();
    x.roundRect(lx, ly, size, size, N * 0.05);
    x.clip();
    x.drawImage(im, ...cut, lx, ly, size, size);
    x.restore();
  } else glyph(x, f.address, lx, ly, size);

  x.fillStyle = col;
  x.fillRect(0, band, N, N - band);
  x.fillStyle = DARK;
  x.textAlign = "center";
  x.textBaseline = "alphabetic";
  const room = N - 2 * m - N * 0.07;
  const line = (s: string, max: number, y: number) => {
    x.font = `800 ${max}px ${f.font}`;
    const w = x.measureText(s).width;
    const px = Math.max(max * 0.5, Math.min(max, (max * room) / w));
    x.font = `800 ${px}px ${f.font}`;
    // still too long at half the size: cut, by whole characters
    const cs = Array.from(s);
    while (cs.length > 1 && x.measureText(cs.join("")).width > room) cs.splice(cs[cs.length - 1] === "…" ? -2 : -1, 2, "…");
    x.fillText(cs.join(""), N / 2, y);
  };
  line(f.word.toUpperCase(), N * 0.14, band + N * 0.145);
  line("$" + f.symbol, N * 0.215, band + N * 0.335);
  x.restore();
}

/** The figure of an address: the same as PixelGlyph draws on the page. */
function glyph(x: CanvasRenderingContext2D, address: string, ox: number, oy: number, size: number) {
  const h = addrHash(address);
  const u = size / 40;
  for (let r = 0; r < 5; r++)
    for (let c = 0; c < 5; c++) {
      const k = c > 2 ? 4 - c : c;
      if ((Math.imul(h ^ (r * 3 + k + 1), 2246822519) >>> 13) % 100 >= 56) continue;
      const lit = (Math.imul(h ^ (r * 7 + k * 13), 3266489917) >>> 11) % 100 < 34;
      x.fillStyle = lit ? BUY : "#f2f4ee";
      x.fillRect(ox + (5.5 + c * 6) * u, oy + (5.5 + r * 6) * u, 5 * u, 5 * u);
    }
}
