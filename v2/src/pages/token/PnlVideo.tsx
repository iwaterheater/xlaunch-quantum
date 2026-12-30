import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cleanSymbol } from "@/components/token";
import { Button, Modal, Skeleton } from "@/components/ui";
import { BRAND, DOMAIN } from "@/config/brand";
import { apiGet, thumb, useCoinUsd } from "@/lib/api";
import { fmtNum, fmtOkb, fmtPct, fmtUsd, shortAddr } from "@/lib/format";
import { useT, type T } from "@/lib/i18n";
import { muxH264, type Sample } from "@/lib/mp4";
import type { Candle, Trade } from "@/lib/types";
import { pnlShareText, tokenUrl } from "./Share";
import type { PositionView, TokenFull } from "./types";

// "Share PnL" as a short video of the trade: the token's market cap drawn over the time the wallet traded it, each
// buy and sell popping up where it happened, a PnL counter running along, then the result. Drawn on a canvas and
// made in the browser: frame by frame with WebCodecs into an MP4 (lib/mp4.ts), so a slow or hidden tab still gets
// every frame; MediaRecorder in real time where WebCodecs can't encode H.264. The last frame is also a PNG.

const W = 1280;
const H = 720;
const FPS = 30;
/** Seconds: the line draws from DRAW_FROM to DRAW_TO, the result card comes in at OUTRO, the video ends at LEN. */
const DRAW_FROM = 0.7;
const DRAW_TO = 6.2;
const OUTRO = 6.7;
const LEN = 9.6;
const SAMPLES = 260;
const IVS = [1, 10, 30, 60, 300, 900, 3600, 14400, 86400];

/** The site's own colours (styles/index.css), written out: a canvas has no CSS variables. */
const C = {
  bg: "#0a0b0a",
  ink: "#f8f9f8",
  muted: "#a3a8a1",
  subtle: "#6d726b",
  line: "rgba(248,249,248,0.07)",
  lime: "#a4de20",
  lime2: "#c9f465",
  limeDeep: "#5f9d12",
  bull: "#a4de20",
  bear: "#ff5f45",
};
const DISPLAY = '"Inter Variable", system-ui, sans-serif';
const SANS = DISPLAY;
const MONO = '"JetBrains Mono Variable", ui-monospace, monospace';

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const easeOut = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);
const easeBack = (x: number) => {
  const c = 1.9;
  const u = clamp01(x) - 1;
  return 1 + (c + 1) * u * u * u + c * u * u;
};

interface Mark {
  ts: number;
  v: number;
  buy: boolean;
  label: string;
  showLabel: boolean;
}
interface Scene {
  sym: string;
  trader: string;
  img: HTMLImageElement | null;
  avatar: HTMLImageElement | null;
  logo: HTMLImageElement | null;
  t0: number;
  t1: number;
  pts: { ts: number; v: number; pct: number }[];
  lo: number;
  hi: number;
  marks: Mark[];
  pct: number;
  pnlLine: string;
  stats: string;
  axis: (v: number) => string;
  L: { pnl: string; buy: string; sell: string; on: string };
}

const okb = (n: number) => fmtOkb(n, 3);

/** The candle interval that covers `span` seconds in at most ~300 candles. */
const intervalFor = (span: number) => IVS.find((iv) => span / iv <= 300) ?? IVS[IVS.length - 1];

function loadImage(src: string | null | undefined): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((res) => {
    const im = new Image();
    // anonymous: an image from another site without CORS fails to load here (and is drawn as a letter) instead of
    // tainting the canvas, which would stop the recording
    im.crossOrigin = "anonymous";
    im.onload = () => res(im);
    im.onerror = () => res(null);
    im.src = src;
  });
}

function buildScene(
  t: T,
  tk: TokenFull,
  pos: PositionView,
  trades: Trade[],
  candles: Candle[],
  iv: number,
  usd: number,
  trader: string,
  images: { img: HTMLImageElement | null; avatar: HTMLImageElement | null; logo: HTMLImageElement | null },
): Scene {
  const asc = [...trades].sort((a, b) => a.ts - b.ts || a.id - b.id);
  const now = Date.now() / 1000;
  const first = asc[0]?.ts ?? tk.created_at;
  const last = asc[asc.length - 1]?.ts ?? first;
  const end = pos.open ? Math.max(now, last) : last;
  const span = Math.max(60, end - first);
  const t0 = Math.max(tk.created_at, first - span * 0.12);
  const t1 = pos.open ? end : end + span * 0.12;

  // the price at any moment: the last candle close (or trade) before it, else the launch price
  const series = [
    ...candles.map((c) => ({ ts: c.time + iv, p: c.close })),
    ...asc.map((x) => ({ ts: x.ts, p: x.price })),
  ].sort((a, b) => a.ts - b.ts);
  let k = 0;
  let price = tk.initial_price || series[0]?.p || tk.price;
  const mult = tk.total_supply * (usd > 0 ? usd : 1);
  const pts: Scene["pts"] = [];
  let j = 0;
  let bal = 0;
  let spent = 0;
  let got = 0;
  for (let i = 0; i < SAMPLES; i++) {
    const ts = t0 + ((t1 - t0) * i) / (SAMPLES - 1);
    while (k < series.length && series[k].ts <= ts) price = series[k++].p;
    while (j < asc.length && asc[j].ts <= ts) {
      const x = asc[j++];
      // OKB in and out as the API's positions count them (the trade's own amount), so the counter ends on the
      // position's PnL
      if (x.is_buy) {
        bal += x.amount;
        spent += x.eth;
      } else {
        bal -= x.amount;
        got += x.eth;
      }
    }
    const p = i === SAMPLES - 1 && pos.open ? tk.price : price;
    const pnl = got + Math.max(0, bal) * p - spent;
    pts.push({ ts, v: p * mult, pct: spent > 0 ? (pnl / spent) * 100 : 0 });
  }

  const marks: Mark[] = asc.map((x) => ({
    ts: x.ts,
    v: x.price * mult,
    buy: !!x.is_buy,
    label: okb(x.eth),
    showLabel: false,
  }));
  // amounts under the buys and over the sells: the larger trades first, none closer than 9% of the width to another
  // one on the same side, at most eight
  const gap = (t1 - t0) * 0.09;
  const shown: Mark[] = [];
  for (const [m] of marks.map((m, i) => [m, asc[i].eth] as const).sort((a, b) => b[1] - a[1])) {
    if (shown.length >= 8) break;
    if (shown.some((o) => o.buy === m.buy && Math.abs(o.ts - m.ts) < gap)) continue;
    m.showLabel = true;
    shown.push(m);
  }

  const vs = [...pts.map((p) => p.v), ...marks.map((m) => m.v)];
  let lo = Math.min(...vs);
  let hi = Math.max(...vs);
  if (hi - lo < hi * 0.02) {
    lo *= 0.97;
    hi *= 1.03;
  }
  const pad = (hi - lo) * 0.14;

  const sign = pos.pnl >= 0 ? "+" : "−";
  const pnlUsd = usd > 0 ? `${sign}${fmtUsd(Math.abs(pos.pnl * usd))}` : "";
  const pnlOkb = `${sign}${okb(Math.abs(pos.pnl))}`;
  return {
    sym: cleanSymbol(tk.symbol),
    trader,
    ...images,
    t0,
    t1,
    pts,
    lo: Math.max(0, lo - pad),
    hi: hi + pad,
    marks,
    pct: pos.pnlPct,
    pnlLine: pnlUsd ? `${pnlUsd} · ${pnlOkb}` : pnlOkb,
    stats: t("Bought {b} · Sold {s}", { b: okb(pos.spent), s: okb(pos.received) }),
    axis: (v) => (usd > 0 ? "$" + fmtNum(v, 2) : fmtNum(v, 2)),
    L: { pnl: t("PnL"), buy: "B", sell: "S", on: t("on {brand}", { brand: BRAND }) },
  };
}

// ---------------------------------------------------------------------------------------------- drawing

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function picture(ctx: CanvasRenderingContext2D, im: HTMLImageElement | null, x: number, y: number, s: number, r: number, letter: string) {
  ctx.save();
  roundRect(ctx, x, y, s, s, r);
  ctx.clip();
  if (im) ctx.drawImage(im, x, y, s, s);
  else {
    const g = ctx.createLinearGradient(x, y, x + s, y + s);
    g.addColorStop(0, C.lime2);
    g.addColorStop(1, C.limeDeep);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, s, s);
    ctx.fillStyle = C.bg;
    ctx.font = `800 ${s * 0.46}px ${DISPLAY}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(letter.slice(0, 1).toUpperCase(), x + s / 2, y + s / 2 + 1);
  }
  ctx.restore();
}

const X0 = 48;
const X1 = W - 130;
const Y0 = 168;
const Y1 = 590;

export function drawFrame(ctx: CanvasRenderingContext2D, s: Scene, t: number) {
  const up = s.pct >= 0;
  const tone = up ? C.bull : C.bear;
  ctx.save();
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  let g = ctx.createRadialGradient(W * 0.12, -40, 0, W * 0.12, -40, 640);
  g.addColorStop(0, "rgba(164,222,32,0.13)");
  g.addColorStop(1, "rgba(164,222,32,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const outK = easeOut((t - OUTRO) / 0.55);
  const pulse = t > OUTRO ? 0.5 + 0.5 * Math.sin((t - OUTRO) * 2.6) : 0;
  g = ctx.createRadialGradient(W / 2, H * 0.55, 0, W / 2, H * 0.55, 620);
  g.addColorStop(0, up ? `rgba(164,222,32,${0.04 + 0.09 * outK + 0.03 * pulse})` : `rgba(255,95,69,${0.05 + 0.1 * outK + 0.03 * pulse})`);
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // ---- header: the token and the trader, the running PnL on the right
  // already half in on the first frame: it is the video's thumbnail
  const hk = easeOut(0.4 + t / 0.6);
  ctx.globalAlpha = hk;
  ctx.translate(0, (1 - hk) * 14);
  picture(ctx, s.img, 48, 44, 68, 16, s.sym);
  ctx.fillStyle = C.ink;
  ctx.font = `800 38px ${DISPLAY}`;
  ctx.textAlign = "left";
  ctx.fillText(`$${s.sym}`, 134, 82);
  picture(ctx, s.avatar, 135, 96, 22, 11, s.trader);
  ctx.font = `500 18px ${SANS}`;
  ctx.fillStyle = C.muted;
  ctx.fillText(`${s.trader} · ${s.L.on}`, 165, 113);
  ctx.translate(0, -(1 - hk) * 14);

  // the counter: the PnL along the line, settling on the position's own figure once the line is drawn
  const pr = clamp01((t - DRAW_FROM) / (DRAW_TO - DRAW_FROM));
  const head = pr * (s.pts.length - 1);
  const i0 = Math.floor(head);
  const fr = head - i0;
  const a = s.pts[i0];
  const b = s.pts[Math.min(s.pts.length - 1, i0 + 1)];
  const running = a.pct + (b.pct - a.pct) * fr;
  const settle = easeOut((t - DRAW_TO) / 0.45);
  const shown = running + (s.pct - running) * settle;
  ctx.globalAlpha = hk * (1 - outK);
  ctx.textAlign = "right";
  ctx.font = `600 14px ${MONO}`;
  ctx.fillStyle = C.subtle;
  ctx.fillText(s.L.pnl.toUpperCase().split("").join(" "), W - 48, 60);
  ctx.font = `800 46px ${DISPLAY}`;
  ctx.fillStyle = shown >= 0 ? C.bull : C.bear;
  ctx.fillText(fmtPct(shown), W - 48, 112);
  ctx.globalAlpha = 1;

  // ---- the chart
  const ck = easeOut(0.4 + t / 0.7);
  const x = (ts: number) => X0 + ((ts - s.t0) / (s.t1 - s.t0)) * (X1 - X0);
  const y = (v: number) => Y1 - ((v - s.lo) / (s.hi - s.lo)) * (Y1 - Y0);
  ctx.globalAlpha = ck;
  ctx.lineWidth = 1;
  ctx.font = `500 13px ${MONO}`;
  ctx.textAlign = "left";
  for (let i = 0; i <= 4; i++) {
    const yy = Y0 + ((Y1 - Y0) * i) / 4;
    ctx.strokeStyle = C.line;
    ctx.beginPath();
    ctx.moveTo(X0, yy);
    ctx.lineTo(X1, yy);
    ctx.stroke();
    ctx.fillStyle = C.subtle;
    ctx.fillText(s.axis(s.hi - ((s.hi - s.lo) * i) / 4), X1 + 16, yy + 4);
  }
  ctx.globalAlpha = 1;

  if (pr > 0) {
    const path: [number, number][] = [];
    for (let i = 0; i <= i0; i++) path.push([x(s.pts[i].ts), y(s.pts[i].v)]);
    if (i0 < s.pts.length - 1) path.push([x(a.ts + (b.ts - a.ts) * fr), y(a.v + (b.v - a.v) * fr)]);
    const [hx, hy] = path[path.length - 1];
    // area under the line
    const area = ctx.createLinearGradient(0, Y0, 0, Y1);
    area.addColorStop(0, "rgba(164,222,32,0.2)");
    area.addColorStop(1, "rgba(164,222,32,0)");
    ctx.beginPath();
    ctx.moveTo(path[0][0], Y1);
    for (const [px, py] of path) ctx.lineTo(px, py);
    ctx.lineTo(hx, Y1);
    ctx.closePath();
    ctx.fillStyle = area;
    ctx.fill();
    // the line
    const lg = ctx.createLinearGradient(X0, 0, X1, 0);
    lg.addColorStop(0, C.limeDeep);
    lg.addColorStop(0.5, C.lime);
    lg.addColorStop(1, C.lime2);
    ctx.save();
    ctx.shadowColor = "rgba(164,222,32,0.5)";
    ctx.shadowBlur = 14;
    ctx.strokeStyle = lg;
    ctx.lineWidth = 3;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();
    path.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
    ctx.stroke();
    ctx.restore();
    // the head
    if (pr < 1) {
      ctx.save();
      ctx.shadowColor = "rgba(201,244,101,0.9)";
      ctx.shadowBlur = 18;
      ctx.fillStyle = "#f3ffd9";
      ctx.beginPath();
      ctx.arc(hx, hy, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // the trades, each popping up as the line reaches it
    const headTs = s.t0 + (s.t1 - s.t0) * pr;
    for (const m of s.marks) {
      if (m.ts > headTs) continue;
      const at = DRAW_FROM + ((m.ts - s.t0) / (s.t1 - s.t0)) * (DRAW_TO - DRAW_FROM);
      const k = easeBack((t - at) / 0.35);
      const mx = x(m.ts);
      const my = y(m.v);
      const col = m.buy ? C.bull : C.bear;
      ctx.save();
      ctx.translate(mx, my);
      ctx.scale(k, k);
      ctx.shadowColor = col;
      ctx.shadowBlur = 16;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(0, 0, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = "rgba(255,255,255,0.85)";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = m.buy ? C.bg : "#fff";
      ctx.font = `700 14px ${SANS}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(m.buy ? s.L.buy : s.L.sell, 0, 1);
      if (m.showLabel) {
        ctx.font = `600 13px ${MONO}`;
        ctx.fillStyle = col;
        ctx.fillText(m.label, 0, m.buy ? 30 : -30);
      }
      ctx.restore();
    }
  }

  // ---- footer: what went in and out, the brand
  ctx.globalAlpha = ck;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.font = `500 16px ${MONO}`;
  ctx.fillStyle = C.muted;
  ctx.fillText(s.stats, 48, 664);
  ctx.textAlign = "right";
  ctx.font = `500 16px ${MONO}`;
  ctx.fillStyle = C.lime2;
  ctx.fillText(DOMAIN, W - 48, 664);
  const sw = ctx.measureText(DOMAIN).width;
  // the wordmark: a white X, the rest in lime, the rocket before it
  ctx.font = `700 24px ${DISPLAY}`;
  const rest = BRAND.slice(1);
  let fx = W - 48 - sw - 22;
  ctx.fillStyle = C.lime;
  ctx.fillText(rest, fx, 665);
  fx -= ctx.measureText(rest).width;
  ctx.fillStyle = C.ink;
  ctx.fillText(BRAND[0], fx, 665);
  fx -= ctx.measureText(BRAND[0]).width + 40;
  if (s.logo) ctx.drawImage(s.logo, fx, 641, 32, 32);
  ctx.globalAlpha = 1;

  // ---- the result
  if (outK > 0) {
    // the chart dims behind the result, fading out at the band's edges
    const dim = ctx.createLinearGradient(0, Y0 - 50, 0, Y1 + 40);
    dim.addColorStop(0, "rgba(10,11,10,0)");
    dim.addColorStop(0.12, `rgba(10,11,10,${0.82 * outK})`);
    dim.addColorStop(0.88, `rgba(10,11,10,${0.82 * outK})`);
    dim.addColorStop(1, "rgba(10,11,10,0)");
    ctx.fillStyle = dim;
    ctx.fillRect(0, Y0 - 50, W, Y1 - Y0 + 90);
    ctx.save();
    ctx.globalAlpha = outK;
    ctx.translate(W / 2, 384);
    const sc = 0.9 + 0.1 * outK;
    ctx.scale(sc, sc);
    ctx.textAlign = "center";
    ctx.font = `600 16px ${MONO}`;
    ctx.fillStyle = C.subtle;
    ctx.fillText(s.L.pnl.toUpperCase().split("").join(" "), 0, -96);
    ctx.shadowColor = tone;
    ctx.shadowBlur = 30 + 14 * pulse;
    ctx.font = `800 124px ${DISPLAY}`;
    ctx.fillStyle = tone;
    ctx.fillText(fmtPct(s.pct), 0, 30);
    ctx.shadowBlur = 0;
    ctx.font = `600 30px ${SANS}`;
    ctx.fillStyle = C.ink;
    ctx.fillText(s.pnlLine, 0, 88);
    ctx.font = `500 20px ${SANS}`;
    ctx.fillStyle = C.muted;
    ctx.fillText(`$${s.sym} · ${s.L.on}`, 0, 128);
    ctx.restore();
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------- recording

/** Every frame drawn at its own time and encoded to H.264, then written as an MP4. Null where it can't be done. */
async function encodeMp4(canvas: HTMLCanvasElement, draw: (t: number) => void, onProgress: (p: number) => void): Promise<Blob | null> {
  if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") return null;
  const base = { width: W, height: H, bitrate: 6_000_000, framerate: FPS, latencyMode: "realtime" as const, avc: { format: "avc" as const } };
  let config: VideoEncoderConfig | null = null;
  for (const codec of ["avc1.640028", "avc1.4d0028", "avc1.42e028", "avc1.42001f"]) {
    const c = { ...base, codec };
    const ok = await VideoEncoder.isConfigSupported(c).catch(() => null);
    if (ok?.supported) {
      config = c;
      break;
    }
  }
  if (!config) return null;
  const samples: Sample[] = [];
  let avcC: Uint8Array | null = null;
  let failed: unknown = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const d = meta?.decoderConfig?.description;
      if (d && !avcC) avcC = ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice() : new Uint8Array(d).slice();
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, key: chunk.type === "key" });
    },
    error: (e) => (failed = e),
  });
  encoder.configure(config);
  const n = Math.round(LEN * FPS);
  for (let i = 0; i < n && !failed; i++) {
    draw(i / FPS);
    const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
    encoder.encode(frame, { keyFrame: i % (FPS * 2) === 0 });
    frame.close();
    // let the encoder keep up, and the page breathe
    while (encoder.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 4));
    if (i % 6 === 0) {
      onProgress(i / n);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  await encoder.flush();
  encoder.close();
  if (failed || !avcC || samples.length < n) return null;
  return muxH264(samples, avcC, W, H, FPS);
}

function pickMime(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  const list = ["video/mp4;codecs=avc1.640028", "video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
  return list.find((m) => MediaRecorder.isTypeSupported(m)) ?? null;
}

async function record(canvas: HTMLCanvasElement, draw: (t: number) => void, onProgress: (p: number) => void): Promise<Blob> {
  const mime = pickMime();
  if (!mime) throw new Error("no recorder");
  const stream = canvas.captureStream(FPS);
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 9_000_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise<void>((res) => (rec.onstop = () => res()));
  draw(0);
  rec.start(250);
  const start = performance.now();
  await new Promise<void>((res) => {
    const loop = () => {
      const t = (performance.now() - start) / 1000;
      draw(Math.min(t, LEN));
      onProgress(Math.min(1, t / LEN));
      if (t < LEN + 0.2) requestAnimationFrame(loop);
      else res();
    };
    requestAnimationFrame(loop);
  });
  rec.stop();
  await stopped;
  stream.getTracks().forEach((tr) => tr.stop());
  return new Blob(chunks, { type: mime.split(";")[0] });
}

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

// ---------------------------------------------------------------------------------------------- the dialog

export function PnlShareDialog({
  open,
  onClose,
  tk,
  position,
  trades,
  trader,
}: {
  open: boolean;
  onClose: () => void;
  tk: TokenFull;
  position: PositionView;
  trades: Trade[];
  trader: { address: string; name?: string | null; avatar?: string | null };
}) {
  const t = useT();
  const usd = useCoinUsd();
  const a = tk.address.toLowerCase();
  const first = trades.reduce((m, x) => Math.min(m, x.ts), Infinity);
  const span = Math.max(60, (position.open ? Date.now() / 1000 : trades.reduce((m, x) => Math.max(m, x.ts), 0)) - (isFinite(first) ? first : tk.created_at));
  const iv = intervalFor(span * 1.3);
  const candles = useQuery({
    queryKey: ["pnl-candles", a, iv],
    queryFn: () => apiGet<Candle[]>(`/api/tokens/${a}/candles?interval=${iv}`),
    enabled: open,
    staleTime: 30_000,
  });
  const name = trader.name || shortAddr(trader.address);
  const [images, setImages] = useState<Parameters<typeof buildScene>[8] | null>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    Promise.all([
      loadImage(tk.image ? thumb(tk.image, 256) : null),
      loadImage(trader.avatar),
      loadImage("/brand/mark-128.png"),
      document.fonts?.load(`800 40px ${DISPLAY}`),
      document.fonts?.load(`500 18px ${SANS}`),
      document.fonts?.load(`500 16px ${MONO}`),
    ]).then(([img, avatar, logo]) => live && setImages({ img, avatar, logo }));
    return () => {
      live = false;
    };
  }, [open, tk.image, trader.avatar]);

  const scene = useMemo(
    () => (candles.data && images && trades.length ? buildScene(t, tk, position, trades, candles.data, iv, usd, name, images) : null),
    [candles.data, images, trades, t, tk, position, iv, usd, name],
  );

  const canvas = useRef<HTMLCanvasElement>(null);
  const [busy, setBusy] = useState<null | number>(null);
  const [video, setVideo] = useState<File | null>(null);
  const [err, setErr] = useState("");
  const recording = busy !== null;

  // the preview: the video on a loop, paused while recording (the recorder draws then)
  useEffect(() => {
    const cv = canvas.current;
    if (!open || !scene || !cv || recording) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    const start = performance.now();
    const loop = () => {
      const tt = ((performance.now() - start) / 1000) % (LEN + 1.2);
      drawFrame(ctx, scene, Math.min(tt, LEN));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [open, scene, recording]);
  useEffect(() => {
    setVideo(null);
  }, [scene]);

  const sym = cleanSymbol(tk.symbol);
  const text = pnlShareText(t, tk.symbol, position.pnlPct);
  const url = tokenUrl(tk.address);
  const base = `xlaunch-${sym.toLowerCase().replace(/[^a-z0-9]+/g, "") || "token"}-pnl`;
  const canShareFiles = (f: File) => typeof navigator !== "undefined" && !!navigator.canShare?.({ files: [f] });

  const makeVideo = async () => {
    const cv = canvas.current;
    const ctx = cv?.getContext("2d");
    if (!cv || !ctx || !scene) return null;
    setErr("");
    setBusy(0);
    try {
      const draw = (tt: number) => drawFrame(ctx, scene, tt);
      const blob = (await encodeMp4(cv, draw, (p) => setBusy(p)).catch(() => null)) ?? (await record(cv, draw, (p) => setBusy(p)));
      const ext = blob.type.includes("mp4") ? "mp4" : "webm";
      const f = new File([blob], `${base}.${ext}`, { type: blob.type });
      setVideo(f);
      return f;
    } catch {
      setErr(t("This browser can't record the video. Download the image instead."));
      return null;
    } finally {
      setBusy(null);
    }
  };
  const downloadVideo = async () => {
    const f = video ?? (await makeVideo());
    if (f) save(f, f.name);
  };
  const shareVideo = async () => {
    const f = video ?? (await makeVideo());
    if (f) navigator.share?.({ files: [f], text: `${text} ${url}` }).catch(() => {});
  };
  const downloadImage = () => {
    const cv = canvas.current;
    const ctx = cv?.getContext("2d");
    if (!cv || !ctx || !scene) return;
    drawFrame(ctx, scene, LEN);
    cv.toBlob((b) => b && save(b, `${base}.png`), "image/png");
  };
  const [copied, setCopied] = useState(false);
  const intent = `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
  const shareFiles = video ? canShareFiles(video) : typeof navigator !== "undefined" && "canShare" in navigator && /Android|iPhone|iPad/i.test(navigator.userAgent);

  // on the page's body: the trader sheet that opens it is a transformed panel, which would hold a fixed modal inside it
  return createPortal(
    <Modal open={open} onClose={recording ? () => {} : onClose} title={t("Share PnL")} width={760}>
      <div className="relative overflow-hidden rounded-[12px] border border-line bg-bg">
        <canvas ref={canvas} width={W} height={H} className="block aspect-video w-full" />
        {!scene && (
          <div className="absolute inset-0 grid place-items-center">
            {candles.isError ? <span className="text-[13px] text-muted">{t("Couldn't load the chart")}</span> : <Skeleton className="h-full w-full rounded-none" />}
          </div>
        )}
        {recording && (
          <div className="absolute inset-x-0 bottom-0 h-1 bg-line">
            <div className="h-full bg-accent transition-[width] duration-200" style={{ width: `${(busy ?? 0) * 100}%` }} />
          </div>
        )}
      </div>
      <p className="mt-3 text-[13.5px] leading-snug text-muted">
        {text} <span className="hex">{url.replace(/^https?:\/\//, "")}</span>
      </p>
      {err && <p className="mt-2 text-[12.5px] text-down">{err}</p>}
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Button variant="primary" className="col-span-2" disabled={!scene || recording} onClick={downloadVideo}>
          {recording ? t("Recording… {p}%", { p: Math.round((busy ?? 0) * 100) }) : t("Download video")}
        </Button>
        <Button variant="outline" disabled={!scene || recording} onClick={downloadImage}>
          {t("Image")}
        </Button>
        {shareFiles ? (
          <Button variant="outline" disabled={!scene || recording} onClick={shareVideo}>
            {t("Share…")}
          </Button>
        ) : (
          <Button
            variant="outline"
            disabled={recording}
            onClick={() => {
              navigator.clipboard?.writeText(`${text} ${url}`);
              setCopied(true);
              setTimeout(() => setCopied(false), 1400);
            }}
          >
            {copied ? t("Copied ✓") : t("Copy post")}
          </Button>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-muted">
        <span>{t("Download the video, then attach it to your post.")}</span>
        <a href={intent} target="_blank" rel="noreferrer" className="font-medium text-ink hover:underline">
          {t("Post on X")} ↗
        </a>
      </div>
    </Modal>,
    document.body,
  );
}
