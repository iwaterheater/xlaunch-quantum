import { useRef } from "react";
import { cx } from "@/components/ui";
import type { LaunchKind } from "@/lib/chain/launch";
import { alpha, mix, Path, route, themeColors, twinkle, useLiveCanvas, type Live, type Packet, type Pt } from "./particles";

// Animated backgrounds for the two kinds of launch on the launch page: a small board seen at a tilt, drawn only in
// glittering points, with a glow over it, traces fanning out from a chip package, packets of light running along them
// and rings. Each one tells its kind:
// - v3, the instant pool: fees run in along the traces and fill the pool; once it is full, a claim carries the
//   creator's share to the wallet.
// - tax, dividends: fees run into the pool while a ring sweeps round it like a clock; when it comes round, the pot is
//   paid out along the traces to every holder, more to the bigger ones.
// Under the pointer the scene wakes up: it runs faster and brighter, its moment comes at once (a claim, a payout), the
// board leans towards the pointer and the points under it light up.
// Canvas 2D at ~30 fps, only while on screen and the tab is visible; one still frame for prefers-reduced-motion.

/** Colours: 0 the scene's own, 1 its highlight, 2 near-white, 3 the fees coming in, 4 dust. */
type Palette = [string, string, string, string, string];

// what a point belongs to; the scene's state lights each group its own way
const G = { trace: 0, pkg: 1, fill: 2, node: 3, clock: 4, board: 5, dust: 6, pad: 7 } as const;

interface Dot {
  x: number;
  y: number;
  /** Its own random number: twinkle phase and speed. */
  r: number;
  c: number;
  g: number;
  base: number;
  amp: number;
  size: number;
  /** The node it belongs to; for a fill, its height (0 bottom, 1 top); round a clock, its angle (0-1). */
  k: number;
  /** Its angle round its ring, for the spinning arc. */
  ang: number;
}

const TILT = (22 * Math.PI) / 180;
const SQUASH = 0.52;

/** A scene: a board seen at a tilt round a focus point, its points, what moves on it and the state that lights them. */
class Scene implements Live {
  dots: Dot[] = [];
  packets: Packet[] = [];
  boost: Record<number, number> = {};
  nodeBoost: number[] = [];
  /** How fast each node's ring spins. */
  nodeSpin: number[] = [];
  /** How full the pool is, 0-1. */
  level = 0;
  /** How far round the clock is, 0-1 (holders), or -1. */
  sweep = -1;
  /** Where the glow sits, on screen, and how big it is. */
  glow: { x: number; y: number; r: number } = { x: 0, y: 0, r: 0 };
  /** 0-1 while the pointer is over the card. */
  hover = 0;
  /** The pointer over the card, in pixels. */
  px = 0;
  py = 0;
  step: (t: number, dt: number) => void = () => {};
  /** What happens the moment the pointer comes onto the card. */
  poke: () => void = () => {};
  private seed: number;

  constructor(
    readonly w: number,
    readonly h: number,
    readonly ox: number,
    readonly oy: number,
    /** Board units to pixels. */
    readonly unit: number,
    seed: number,
  ) {
    this.seed = seed;
  }
  rnd() {
    // mulberry32: the same layout every time for a card of the same size
    let x = (this.seed = (this.seed + 0x6d2b79f5) | 0);
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  }
  /** Board (u, v) to the screen. */
  proj(u: number, v: number): Pt {
    const c = Math.cos(TILT);
    const s = Math.sin(TILT);
    return [this.ox + (u * c - v * s) * this.unit, this.oy + (u * s + v * c) * SQUASH * this.unit];
  }
  /** A point on the screen. Off-canvas points are dropped. */
  put(x: number, y: number, c: number, g: number, base: number, amp: number, size = 1.1, k = 0, ang = 0) {
    if (x < -4 || y < -4 || x > this.w + 4 || y > this.h + 4) return;
    this.dots.push({ x, y, r: this.rnd(), c, g, base, amp, size, k, ang });
  }
  /** A point on the board. */
  dot(u: number, v: number, c: number, g: number, base: number, amp: number, size = 1.1, k = 0, ang = 0) {
    const [x, y] = this.proj(u, v);
    this.put(x, y, c, g, base, amp, size, k, ang);
  }
  /** The board itself: a dot grid that fades out with distance. */
  board(reach: number, step = 7.5) {
    for (let u = -reach; u <= reach; u += step)
      for (let v = -reach; v <= reach; v += step) {
        const f = 1 - Math.hypot(u, v) / reach;
        if (f > 0) this.dot(u, v, this.rnd() < 0.2 ? 4 : 0, G.board, 0.03 * f, 0.4 * f, 1);
      }
  }
  trace(p: Path, c = 0, base = 0.1, amp = 0.6, step = 2.3) {
    for (let d = 0; d <= p.len; d += step) {
      const [u, v] = p.at(d);
      const f = Math.max(0.25, 1 - d / (p.len * 1.4));
      this.dot(u, v, c, G.trace, base, amp * f);
    }
  }
  /** A chip package: a double rim, pads all round it, and a grid inside that fills from the bottom. */
  pkg(s: number, fill: boolean, u0 = 0, v0 = 0) {
    for (const e of [s, s - 2.6])
      for (let d = -e; d <= e + 0.01; d += 2.2) {
        this.dot(u0 + d, v0 - e, 1, G.pkg, 0.3, 0.6, 1.2);
        this.dot(u0 + d, v0 + e, 1, G.pkg, 0.3, 0.6, 1.2);
        if (Math.abs(d) < e - 1) {
          this.dot(u0 - e, v0 + d, 1, G.pkg, 0.3, 0.6, 1.2);
          this.dot(u0 + e, v0 + d, 1, G.pkg, 0.3, 0.6, 1.2);
        }
      }
    for (let d = -s + 3; d <= s - 3 + 0.01; d += 5)
      for (const [pu, pv] of [
        [d, -s - 4],
        [d, s + 4],
        [-s - 4, d],
        [s + 4, d],
      ] as Pt[]) {
        this.dot(u0 + pu, v0 + pv, 1, G.pad, 0.35, 0.6, 1.3);
        this.dot(u0 + pu + (Math.abs(pu) > s ? Math.sign(pu) * 1.6 : 0), v0 + pv + (Math.abs(pv) > s ? Math.sign(pv) * 1.6 : 0), 1, G.pad, 0.3, 0.6, 1.2);
      }
    if (!fill) return;
    const m = s - 5;
    for (let v = -m; v <= m + 0.01; v += 2.8)
      for (let u = -m; u <= m + 0.01; u += 2.8) this.dot(u0 + u, v0 + v, this.rnd() < 0.3 ? 2 : 1, G.fill, 0, 0, 1.25, (m - v) / (2 * m));
  }
  /** Traces fanning out from the pads to far off, as on the hero's board. Returned running inwards. */
  fan(s: number, perSide: number, reach: number, skip?: (u: number, v: number) => boolean) {
    const out: Path[] = [];
    const sides: [Pt, Pt, Pt][] = [
      [
        [-1, 0],
        [0, 1],
        [-s - 5, 0],
      ],
      [
        [1, 0],
        [0, 1],
        [s + 5, 0],
      ],
      [
        [0, -1],
        [1, 0],
        [0, -s - 5],
      ],
      [
        [0, 1],
        [1, 0],
        [0, s + 5],
      ],
    ];
    for (const [n, along, at] of sides)
      for (let i = 0; i < perSide; i++) {
        const off = (i - (perSide - 1) / 2) * ((2 * s - 6) / Math.max(1, perSide - 1));
        const a: Pt = [at[0] + along[0] * off, at[1] + along[1] * off];
        const lean = off / s; // the outer ones lean out, like a fan
        const len = reach * (0.45 + 0.55 * this.rnd());
        const k1 = 6 + 10 * this.rnd();
        const b: Pt = [a[0] + n[0] * k1, a[1] + n[1] * k1];
        const run = len * 0.35 * lean;
        const c: Pt = [b[0] + n[0] * Math.abs(run) + along[0] * run, b[1] + n[1] * Math.abs(run) + along[1] * run];
        const d: Pt = [c[0] + n[0] * len, c[1] + n[1] * len];
        if (skip?.(d[0], d[1])) continue;
        out.push(new Path([d, c, b, a]));
      }
    return out;
  }
  /** A ring like a qubit's: points round it, a core, an arc of light that runs round. */
  ring(u: number, v: number, rad: number, c: number, node: number, base = 0.28) {
    const n = Math.max(10, Math.round((rad * 2 * Math.PI) / 2.2));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      this.dot(u + Math.cos(a) * rad, v + Math.sin(a) * rad, c, G.node, base, 0.5, 1.1, node, a);
    }
    for (let i = 0; i < 4; i++) this.dot(u + (this.rnd() - 0.5) * rad * 0.5, v + (this.rnd() - 0.5) * rad * 0.5, 2, G.node, base + 0.15, 0.7, 1.4, node, -1);
  }
  /** Dust drifting over everything. */
  dust(n: number) {
    for (let i = 0; i < n; i++) this.put(this.rnd() * this.w, this.rnd() * this.h, 4, G.dust, 0.02, 0.9, 1.2);
  }
  send(path: Path, t0: number, speed: number, c: number, size: number, done?: () => void) {
    this.packets.push({ path, t0, dur: path.len / speed, c, size, done });
  }
  update(t: number, dt: number) {
    this.step(t, dt);
    // arrivals run after the list is settled, so the packets they send are kept
    const arrived: Packet[] = [];
    this.packets = this.packets.filter((p) => t < p.t0 + p.dur || (arrived.push(p), false));
    arrived.forEach((p) => p.done?.());
  }
}

/** Board units to pixels: the board is seen close up, so the scene fills the card and runs off its edges. */
const ZOOM = 1.5;
const unitOf = (w: number, h: number) => (w < 420 ? 0.85 : 1) * ZOOM * Math.max(0.55, Math.min(1.25, h / 150));

/** Fees run in along the traces and fill the pool; full, it is claimed to your wallet. */
function walletScene(w: number, h: number): Scene {
  const sc = new Scene(w, h, w * (w < 420 ? 0.85 : 0.81), h * 0.58, unitOf(w, h), Math.round(w * 7 + h));
  const s = 17;
  sc.glow = { x: sc.ox, y: sc.oy, r: h * 0.75 };
  sc.board(150);
  const W: Pt = [s + 2, -s - 28];
  // the wallet's corner of the board stays clear of fan traces
  const ins = sc.fan(s, 4, 130, (u, v) => u > 0 && v < -s);
  ins.forEach((p) => sc.trace(p));
  const claim = new Path([
    [s * 0.4, -s - 5],
    [s * 0.4, W[1] + (W[0] - 8 - s * 0.4)],
    [W[0] - 8, W[1]],
  ]);
  sc.trace(claim, 1, 0.14, 0.6);
  sc.pkg(s, true);
  sc.ring(W[0], W[1], 8, 1, 0, 0.3);
  sc.dust(14);

  let next = 0;
  let claiming = false;
  let drainFrom = Infinity;
  let flashP = 0;
  let flashW = 0;
  let now = 0;
  sc.nodeBoost = [0];
  sc.nodeSpin = [1.2];
  sc.step = (t, dt) => {
    now = t;
    if (!claiming && t >= next) {
      sc.send(ins[Math.floor(sc.rnd() * ins.length)], t, 75 + sc.rnd() * 45, 3, 1, () => {
        sc.level = Math.min(1, sc.level + 0.085);
        flashP = 1;
      });
      next = t + (0.3 + sc.rnd() * 0.5) / (1 + 2.5 * sc.hover);
    }
    if (!claiming && sc.level >= 1) {
      claiming = true;
      drainFrom = t + 0.35;
      for (let i = 0; i < 8; i++)
        sc.send(
          claim,
          drainFrom + i * 0.09,
          110,
          i % 3 ? 1 : 2,
          1.5,
          i === 0 ? () => (flashW = 1) : i === 7 ? () => ((claiming = false), (next = now + 1.2)) : undefined,
        );
    }
    if (t > drainFrom) sc.level = Math.max(0, sc.level - dt / 0.8);
    if (!claiming) drainFrom = Infinity;
    flashP *= Math.exp(-dt * 3);
    flashW *= Math.exp(-dt * 1.2);
    sc.boost[G.pkg] = 0.45 * flashP + (claiming ? 0.3 : 0);
    sc.boost[G.pad] = 0.3 * flashP;
    sc.nodeBoost[0] = 1.3 * flashW;
    sc.nodeSpin[0] = 1.2 + 6 * flashW;
  };
  // the pointer comes on: a full enough pool is claimed now, an emptier one gets a rush of fees
  sc.poke = () => {
    if (claiming) return;
    if (sc.level > 0.25) sc.level = 1;
    else
      for (let i = 0; i < 6; i++)
        sc.send(ins[Math.floor(sc.rnd() * ins.length)], now + i * 0.07, 115, 3, 1.1, () => {
          sc.level = Math.min(1, sc.level + 0.085);
          flashP = 1;
        });
  };
  return sc;
}

/** Fees run into the pool while a ring sweeps round it; when it comes round, every holder is paid, by size. */
function holdersScene(w: number, h: number): Scene {
  const sc = new Scene(w, h, w * (w < 420 ? 0.83 : 0.8), h * 0.5, unitOf(w, h), Math.round(w * 11 + h));
  const s = 12;
  const R = s + 10;
  sc.glow = { x: sc.ox + 20, y: sc.oy, r: h * 0.8 };
  sc.board(150);
  // holders round the pool, mostly on the far side from the text, sized by how much each holds
  const spots: [number, number, number][] = [
    [40, -34, 1],
    [66, -8, 0.5],
    [34, 22, 0.8],
    [80, 26, 0.3],
    [14, 46, 0.6],
    [56, 50, 0.4],
    [88, -36, 0.35],
    [18, -58, 0.55],
  ];
  // shrink the spread until every holder is on the card
  let fit = 1;
  for (let tries = 0; tries < 12; tries++) {
    const ok = spots.every(([u, v, wt]) => {
      const [x, y] = sc.proj(u * fit, v * fit);
      const r = (3 + 4 * wt) * sc.unit;
      return x < w - 4 && y > 4 && y < h - 4 && x - r > 0;
    });
    if (ok) break;
    fit *= 0.9;
  }
  const holders = spots.map(([u, v, wt]) => ({ u: u * fit, v: v * fit, wt, rr: 3 + 4 * wt }));
  const outs = holders.map((hd) => {
    // leave the pool on the side facing the holder
    const ang = Math.atan2(hd.v, hd.u);
    const a: Pt = [Math.cos(ang) * (s + 5), Math.sin(ang) * (s + 5)];
    const back = Math.hypot(hd.u - a[0], hd.v - a[1]) || 1;
    return route(a, [hd.u - ((hd.u - a[0]) / back) * (hd.rr + 1.5), hd.v - ((hd.v - a[1]) / back) * (hd.rr + 1.5)], 0.3 + 0.4 * sc.rnd());
  });
  const ins = [-0.6, 0, 0.6].map((f) => {
    const v = f * (s - 3);
    return route([-130, v + f * 50], [-s - 5, v], 0.6 + 0.2 * sc.rnd());
  });
  sc.fan(s, 3, 120, (u, v) => u > -s || Math.abs(v) < s).forEach((p) => sc.trace(p, 0, 0.07, 0.45));
  ins.forEach((p) => sc.trace(p, 3, 0.08, 0.5));
  outs.forEach((p) => sc.trace(p, 0, 0.1, 0.55));
  const n = Math.round((R * 2 * Math.PI) / 2.2);
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
    sc.dot(Math.cos(a) * R, Math.sin(a) * R, 0, G.clock, 0.1, 0.4, 1.1, i / n);
  }
  sc.pkg(s, true);
  holders.forEach((hd, k) => sc.ring(hd.u, hd.v, hd.rr, 0, k, 0.22));
  sc.dust(14);

  const ROUND = 6; // seconds an "hour" takes here
  let next = 0;
  let round = 0;
  let flashS = 0;
  let drainUntil = 0;
  let now = 0;
  let clock0 = 0;
  sc.nodeBoost = holders.map(() => 0);
  sc.nodeSpin = holders.map((hd) => 0.8 + hd.wt);
  const payout = (t: number) => {
    flashS = 1;
    drainUntil = t + 0.5;
    holders.forEach((hd, k) =>
      sc.send(outs[k], t + 0.1, 75 * (1 + 0.5 * sc.hover), k % 3 ? 0 : 1, 0.8 + 1.1 * hd.wt, () => {
        sc.nodeBoost[k] = 0.5 + 1.1 * hd.wt;
        sc.nodeSpin[k] = 6;
      }),
    );
  };
  sc.step = (t, dt) => {
    now = t;
    if (t >= next) {
      sc.send(ins[Math.floor(sc.rnd() * ins.length)], t, 75 + sc.rnd() * 40, 3, 1, () => {
        sc.level = Math.min(1, sc.level + 0.12);
        flashS = Math.max(flashS, 0.5);
      });
      next = t + (0.4 + sc.rnd() * 0.55) / (1 + 2.5 * sc.hover);
    }
    sc.sweep = ((t - clock0) % ROUND) / ROUND;
    const r = Math.floor((t - clock0) / ROUND);
    if (r !== round) {
      round = r;
      payout(t);
    }
    if (t < drainUntil) sc.level = Math.max(0, sc.level - dt / 0.45);
    flashS *= Math.exp(-dt * 2.2);
    sc.nodeBoost = sc.nodeBoost.map((b) => b * Math.exp(-dt * 1.2));
    sc.nodeSpin = sc.nodeSpin.map((v, k) => v + (0.8 + holders[k].wt - v) * Math.min(1, dt * 1.5));
    sc.boost[G.pkg] = 0.6 * flashS;
    sc.boost[G.pad] = 0.4 * flashS;
  };
  // the pointer comes on: the hour comes round now
  sc.poke = () => {
    clock0 = now;
    round = 0;
    payout(now);
  };
  return sc;
}

const SCENES: Record<LaunchKind, (w: number, h: number) => Scene> = { v3: walletScene, tax: holdersScene };

/** The instant pool glows lime, dividends gold. */
function palette(kind: LaunchKind): Palette {
  const c = themeColors();
  const own = kind === "tax" ? c.gold : c.grad2;
  // fees come in as the lime of the site's buys
  return [own, mix(own, "#ffffff", 0.35), c.white, c.grad1, c.dust];
}

function draw(g: CanvasRenderingContext2D, sc: Scene, cols: Palette, t: number) {
  const { w, h } = sc;
  const e = sc.hover;
  g.clearRect(0, 0, w, h);
  g.save();
  // under the pointer the board leans towards it
  const lx = (sc.px / w - 0.5) * 9 * e;
  const ly = (sc.py / h - 0.5) * 6 * e;
  g.translate(lx, ly);
  // the light over the chip, and a spot of light under the pointer
  const glow = g.createRadialGradient(sc.glow.x, sc.glow.y, 0, sc.glow.x, sc.glow.y, sc.glow.r);
  glow.addColorStop(0, alpha(cols[0], 0.2 * (1 + 0.7 * e)));
  glow.addColorStop(0.45, alpha(cols[0], 0.06 * (1 + 0.7 * e)));
  glow.addColorStop(1, alpha(cols[0], 0));
  g.fillStyle = glow;
  g.fillRect(-lx, -ly, w, h);
  const sx = sc.px - lx;
  const sy = sc.py - ly;
  if (e > 0.01) {
    const spot = g.createRadialGradient(sx, sy, 0, sx, sy, h * 0.7);
    spot.addColorStop(0, alpha(cols[0], 0.16 * e));
    spot.addColorStop(1, alpha(cols[0], 0));
    g.fillStyle = spot;
    g.fillRect(-lx, -ly, w, h);
  }

  g.globalCompositeOperation = "lighter";
  const gain = 1 + 0.35 * e;
  const near = 2 * 42 * 42;
  let last = -1;
  for (const d of sc.dots) {
    let a: number;
    let sz = d.size * (0.55 + 0.45 * sc.unit);
    if (d.g === G.fill) {
      // the pool's grid: lit up to how full it is
      const lit = sc.level > 0.02 && d.k <= sc.level + 0.001;
      a = lit ? 0.3 + 0.75 * twinkle(d.r, t, 1.3) : 0.04 + 0.14 * twinkle(d.r, t, 0.8);
    } else if (d.g === G.clock) {
      // the sweep: what has come round is lit, the hand brightest
      const ahead = (d.k - sc.sweep + 1) % 1;
      const behind = (sc.sweep - d.k + 1) % 1;
      a = d.base + d.amp * twinkle(d.r, t) + (behind < 0.92 ? 0.18 : 0) + Math.max(0, 1 - Math.min(ahead, behind) * 16) * 1;
    } else if (d.g === G.node) {
      const b = sc.nodeBoost[d.k] ?? 0;
      const spin = d.ang < 0 ? 0 : Math.pow(0.5 + 0.5 * Math.cos(d.ang - t * (sc.nodeSpin[d.k] ?? 1)), 10);
      a = d.base + d.amp * twinkle(d.r, t) + spin * 0.7 + b;
      sz *= 1 + 0.35 * Math.min(1, b);
    } else {
      a = d.base + d.amp * twinkle(d.r, t, d.g === G.dust ? 0.6 : 1) + (sc.boost[d.g] ?? 0);
    }
    // the points under the pointer light up
    if (e > 0.01) a *= 1 + 1.6 * e * Math.exp(-((d.x - sx) ** 2 + (d.y - sy) ** 2) / near);
    if (a < 0.012) continue;
    if (d.c !== last) {
      g.fillStyle = cols[d.c];
      last = d.c;
    }
    g.globalAlpha = Math.min(1, a * gain);
    g.fillRect(d.x - sz / 2, d.y - sz / 2, sz, sz);
  }
  // packets: a soft glow, a fading tail and a bright head
  for (const p of sc.packets) {
    const f = (t - p.t0) / p.dur;
    if (f < 0 || f > 1) continue;
    const at = f * p.path.len;
    const [x, y] = sc.proj(...p.path.at(at));
    g.fillStyle = cols[p.c];
    g.globalAlpha = 0.18 * gain;
    g.beginPath();
    g.arc(x, y, 3.6 * p.size, 0, Math.PI * 2);
    g.fill();
    for (let i = 1; i <= 7; i++) {
      const [tx, ty] = sc.proj(...p.path.at(at - i * 2.2));
      const s = 1.6 * p.size * (1 - i / 9);
      g.globalAlpha = Math.min(1, 0.8 * (1 - i / 8) * gain);
      g.fillRect(tx - s / 2, ty - s / 2, s, s);
    }
    g.fillStyle = cols[2];
    g.globalAlpha = Math.min(1, gain);
    const s = 2 * p.size;
    g.fillRect(x - s / 2, y - s / 2, s, s);
  }
  g.restore();
}

/**
 * The animated background of one kind of launch. Put it first inside a `group relative isolate` card: it clips itself to
 * the card's corners, so the card can let a tooltip out.
 */
export function FeeScene({ kind, active, className }: { kind: LaunchKind; active: boolean; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLiveCanvas<Scene>(
    ref,
    () => {
      const cols = palette(kind);
      return { make: SCENES[kind], paint: (g, sc, t) => draw(g, sc, cols, t) };
    },
    [kind],
    (cv) => cv.closest("label") ?? cv.parentElement,
  );

  return (
    <span aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-[inherit]">
      <canvas
        ref={ref}
        className={cx(
          "absolute inset-0 size-full origin-right transition-[opacity,scale] duration-500 group-hover:scale-[1.04]",
          // the title sits on the left: the scene fades in towards the right
          "[mask-image:linear-gradient(90deg,rgba(0,0,0,0.1)_0%,rgba(0,0,0,0.3)_34%,#000_58%)]",
          active ? "opacity-100" : "opacity-45 group-hover:opacity-75",
          className,
        )}
      />
    </span>
  );
}
