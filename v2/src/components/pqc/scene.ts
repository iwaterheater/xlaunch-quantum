// The launch computer, built from instanced boxes and cylinders as a real board would be: a processor module (package
// substrate, anodised housing with cooling fins, a plate for words on one face (sign.ts), a nickel heat spreader) that is
// also a launch pad. A glass case in a machined frame stands on it, and inside, over a ring of pad lights, hovers the XLaunch
// rocket (the engine draws the rocket itself; the scene keeps its place as `rocket`). Silver traces fan out from the
// processor to vias and to the chips that stand for tokens. Round it the board is filled as boards are: power stages in
// the corners, chips with their capacitors, connectors, heatsinks, and copper, pads and silkscreen printed on the
// solder mask (see `print`).
// Units are arbitrary (one is about 4 mm); the board is the plane y = 0.

import { add, cross, len, norm, scale, sub, type V3 } from "./gl";
import { MAT } from "./shaders";

export interface Inst {
  c: V3;
  x: V3; // half-extent along local x (world vector)
  y: V3;
  z: V3;
  mat: number;
  seed: number;
}

export type Kind = 0 | 1; // box, cylinder

/** One stretch of a trace: the instance lights up as a signal runs through it. */
export interface Seg {
  a: V3;
  b: V3;
  s0: number;
  s1: number;
  idx: number; // box instance
}

export interface Trace {
  segs: Seg[];
  len: number;
  hue: number; // 0 lime .. 1 white: the colour of the processor's own chatter on it
  block: number; // the chip at its far end, or -1
}

/** A chip on the board that carries a token. */
export interface Block {
  c: V3; // centre of its top face
  half: number;
  body: number; // box instance
  led: number; // box instance: its status LED on the board beside it
  trace: number;
}

/** What is printed on the board, in board coordinates (x, z). */
export type Shape =
  | { t: "rect"; x: number; z: number; w: number; h: number; lw?: number } // outline when lw is set, else filled
  | { t: "line"; pts: [number, number][]; w: number }
  | { t: "dot"; x: number; z: number; r: number; ring?: number }
  | { t: "text"; x: number; z: number; s: string; size: number; rot?: number };
export interface Print {
  ink: Shape[]; // silkscreen
  copper: Shape[]; // copper under the solder mask
  gold: Shape[]; // bare pads
}

export interface PqcScene {
  boxes: Inst[];
  cyls: Inst[];
  glass: Inst[];
  traces: Trace[];
  blocks: Block[];
  /** Lit parts (LEDs) that are always on, with their colour (0 lime .. 1 gold) and strength. Those with a `ph` are the
   *  pad's lights: a light runs round them, each lit when it passes its angle. */
  glow: { kind: Kind; idx: number; hue: number; k: number; ph?: number }[];
  /** Where the rocket hovers in the glass case: its centre and a radius round it. */
  rocket: { c: V3; r: number };
  shellBox: { base: number; top: number };
  decal: [number, number]; // width, height of the engraved face (world units)
  /** Cylinders before this index stand on the board; the rest are the pad under the rocket, left out of the height map. */
  lowCyls: number;
  print: Print;
  printR: number; // the print covers x, z in [-printR, printR]
  lidHalf: number;
}

export const SUB_HALF = 5.6;
const SUB_H = 0.35;
const BODY_HALF = 4.6;
const BODY_TOP = 2.35;
const LID_HALF = 4.3;
const LID_TOP = 2.5;
const CUBE_HALF = 3.9;
const CUBE_TOP = LID_TOP + 7.0;
const PRINT_R = 32;

type Rect = [number, number, number, number]; // x0, z0, x1, z1

export function buildPqc(small = false): PqcScene {
  const boxes: Inst[] = [];
  const cyls: Inst[] = [];
  const glow: PqcScene["glow"] = [];
  const print: Print = { ink: [], copper: [], gold: [] };
  let rnd = 0x2f6b9e13;
  const rand = () => {
    rnd ^= rnd << 13;
    rnd ^= rnd >>> 17;
    rnd ^= rnd << 5;
    return ((rnd >>> 0) % 100000) / 100000;
  };
  const pick = <T>(a: T[]) => a[Math.floor(rand() * a.length)];

  const box = (c: V3, h: V3, mat: number) => boxes.push({ c, x: [h[0], 0, 0], y: [0, h[1], 0], z: [0, 0, h[2]], mat, seed: rand() }) - 1;
  const cyl = (c: V3, r: number, hh: number, mat: number) => cyls.push({ c, x: [r, 0, 0], y: [0, hh, 0], z: [0, 0, r], mat, seed: rand() }) - 1;
  /** A bar from a to b, w wide and th thick (half), lying flat unless it is vertical. */
  const bar = (a: V3, b: V3, w: number, th: number, mat: number) => {
    const d = sub(b, a);
    const l = len(d);
    const u = scale(d, 1 / (l || 1));
    const up: V3 = Math.abs(u[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const side = norm(cross(up, u));
    const top = cross(u, side);
    return boxes.push({ c: scale(add(a, b), 0.5), x: scale(u, l / 2 + w / 2), y: scale(top, th), z: scale(side, w / 2), mat, seed: rand() }) - 1;
  };
  const lit = (kind: Kind, idx: number, hue: number, k: number, ph?: number) => glow.push({ kind, idx, hue, k, ph });

  // what is taken on the board, so nothing lands on anything else
  const occ: Rect[] = [];
  const free = (r: Rect) => !occ.some((o) => r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1]);
  const take = (r: Rect) => occ.push(r);
  const around = (x: number, z: number, hx: number, hz: number): Rect => [x - hx, z - hz, x + hx, z + hz];
  const ink = (s: Shape) => print.ink.push(s);
  const cu = (s: Shape) => print.copper.push(s);
  const pad = (x: number, z: number, w: number, h: number) => print.gold.push({ t: "rect", x, z, w, h });
  const ref = { U: 2, C: 1, R: 1, L: 1, D: 1, J: 1, Q: 1, Y: 1 };
  const des = (k: keyof typeof ref) => `${k}${ref[k]++}`;
  const boxPin = (c: V3, h: V3) => box(c, h, MAT.PIN);

  /** A two-terminal chip part (capacitor or resistor) with tinned ends, lying along x or z, on its pads. */
  const passive = (x: number, z: number, alongX: boolean, L = 0.4, res = false, y0 = 0) => {
    const W = L * 0.5;
    const H = L * 0.3;
    const hx = (v: number, w: number): V3 => (alongX ? [v, H / 2, w] : [w, H / 2, v]);
    box([x, y0 + H / 2, z], hx(L / 2 - 0.05, W / 2), res ? MAT.BLOCK : MAT.CERAMIC);
    for (const s of [-1, 1]) {
      const ex = alongX ? x + s * (L / 2 - 0.045) : x;
      const ez = alongX ? z : z + s * (L / 2 - 0.045);
      boxPin([ex, y0 + H / 2, ez], alongX ? [0.045, H / 2 + 0.006, W / 2 + 0.006] : [W / 2 + 0.006, H / 2 + 0.006, 0.045]);
      if (!y0) pad(alongX ? ex + s * 0.02 : ex, alongX ? ez : ez + s * 0.02, alongX ? 0.16 : W * 1.35, alongX ? W * 1.35 : 0.16);
    }
  };
  /**
   * A chip: a QFP with gull-wing leads all round, or a BGA package with a metal lid. Copper fans out from its
   * leads under the mask, and it gets an outline and a designator in the silkscreen. Returns its top centre.
   */
  const chip = (x: number, z: number, half: number, qfp: boolean, opts: { fan?: V3; label?: boolean; lid?: number } = {}) => {
    let body: number;
    let topY: number;
    if (qfp) {
      const h = 0.24 + rand() * 0.08;
      body = box([x, 0.05 + h / 2, z], [half, h / 2, half], MAT.BLOCK);
      topY = 0.05 + h;
      const n = Math.max(5, Math.floor((2 * half - 0.3) / 0.2));
      const pitch = (2 * half - 0.3) / (n - 1);
      const dirs: [number, number][] = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      for (const [dx, dz] of dirs) {
        const along = dx !== 0;
        for (let j = 0; j < n; j++) {
          const p = -half + 0.15 + j * pitch;
          const fx = x + dx * (half + 0.12) + (along ? 0 : p);
          const fz = z + dz * (half + 0.12) + (along ? p : 0);
          boxPin([fx, 0.022, fz], along ? [0.085, 0.022, 0.034] : [0.034, 0.022, 0.085]);
          const sx = x + dx * (half + 0.035) + (along ? 0 : p);
          const sz = z + dz * (half + 0.035) + (along ? p : 0);
          boxPin([sx, 0.085, sz], [0.034, 0.055, 0.034]);
          const px = x + dx * (half + 0.15) + (along ? 0 : p);
          const pz = z + dz * (half + 0.15) + (along ? p : 0);
          pad(px, pz, along ? 0.3 : 0.1, along ? 0.1 : 0.3);
          // copper out from every other lead on the sides that do not face the trace
          const facing = opts.fan && dx === -opts.fan[0] && dz === -opts.fan[2];
          if (!facing && j % 2 === 0 && rand() < 0.85) {
            const o1 = half + 0.3 + rand() * 0.25;
            const side = (j < n / 2 ? -1 : 1) * (0.25 + rand() * 0.5);
            const o2 = o1 + Math.abs(side);
            const o3 = o2 + 0.3 + rand() * 0.9;
            const pt = (o: number, s: number): [number, number] => (along ? [x + dx * o, z + p + s] : [x + p + s, z + dz * o]);
            const pts = [pt(half + 0.25, 0), pt(o1, 0), pt(o2, side), pt(o3, side)];
            cu({ t: "line", pts, w: 0.06 });
            cu({ t: "dot", x: pts[3][0], z: pts[3][1], r: 0.085, ring: 0.03 });
          }
        }
      }
      ink({ t: "rect", x, z, w: 2 * half + 0.7, h: 2 * half + 0.7, lw: 0.04 });
      ink({ t: "dot", x: x - half - 0.45, z: z - half - 0.45, r: 0.07 });
    } else {
      const sh = half;
      box([x, 0.06, z], [sh, 0.05, sh], MAT.SUBSTRATE);
      // a black anodised heat spreader, as on graphics chips
      const lid = opts.lid ?? 0.7;
      const rim = (1 + lid) / 2 + 0.01;
      body = box([x, 0.11 + 0.065, z], [sh * lid, 0.065, sh * lid], MAT.BODY);
      topY = 0.24;
      // capacitors on the package round its lid
      for (const s of [-1, 1]) {
        passive(x + s * sh * rim, z + sh * 0.3, false, 0.22, false, 0.11);
        passive(x + s * sh * rim, z - sh * 0.3, false, 0.22, false, 0.11);
        passive(x + sh * 0.3, z + s * sh * rim, true, 0.22, false, 0.11);
      }
      ink({ t: "rect", x, z, w: 2 * sh + 0.4, h: 2 * sh + 0.4, lw: 0.04 });
      // the balls' copper escapes as a fan of short lines on every side
      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as [number, number][]) {
        if (opts.fan && dx === -opts.fan[0] && dz === -opts.fan[2]) continue;
        const along = dx !== 0;
        const n = Math.floor(sh * 3);
        for (let j = 0; j < n; j++) {
          const p = -sh * 0.8 + (j * sh * 1.6) / Math.max(1, n - 1);
          const o1 = sh + 0.35;
          const o2 = o1 + 0.3 + rand() * 0.8;
          const pt = (o: number): [number, number] => (along ? [x + dx * o, z + p] : [x + p, z + dz * o]);
          cu({ t: "line", pts: [pt(sh * 0.9), pt(o1), pt(o2)], w: 0.055 });
          cu({ t: "dot", x: pt(o2)[0], z: pt(o2)[1], r: 0.08, ring: 0.03 });
        }
      }
    }
    if (opts.label !== false) ink({ t: "text", x: x - half, z: z - half - 0.55, s: des("U"), size: 0.34 });
    return { body, topY };
  };

  // ---------------------------------------------------------------------------------------- the processor
  box([0, -0.5, 0], [160, 0.5, 160], MAT.BOARD);
  box([0, SUB_H / 2, 0], [SUB_HALF, SUB_H / 2, SUB_HALF], MAT.SUBSTRATE);
  box([0, (SUB_H + BODY_TOP) / 2, 0], [BODY_HALF, (BODY_TOP - SUB_H) / 2, BODY_HALF], MAT.BODY);
  box([0, (BODY_TOP + LID_TOP) / 2, 0], [LID_HALF, (LID_TOP - BODY_TOP) / 2, LID_HALF], MAT.LID);
  take(around(0, 0, SUB_HALF + 0.6, SUB_HALF + 0.6));
  ink({ t: "rect", x: 0, z: 0, w: 2 * SUB_HALF + 0.8, h: 2 * SUB_HALF + 0.8, lw: 0.05 });
  ink({ t: "text", x: -SUB_HALF - 0.2, z: -SUB_HALF - 0.75, s: "U1", size: 0.42 });

  // fins on three sides; the fourth (+x) carries the engraving, with a few fins at its far end
  const FIN_Y = (SUB_H + BODY_TOP) / 2 - 0.05;
  for (let i = 0; i < 24; i++) {
    const x = -4.15 + (i * 8.3) / 23;
    box([x, FIN_Y, BODY_HALF + 0.13], [0.06, 0.62, 0.15], MAT.FIN);
    box([x, FIN_Y, -BODY_HALF - 0.13], [0.06, 0.62, 0.15], MAT.FIN);
    box([-BODY_HALF - 0.13, FIN_Y, x], [0.15, 0.62, 0.06], MAT.FIN);
  }
  for (const z of [-4.15, -3.8, -3.45]) box([BODY_HALF + 0.13, FIN_Y, z], [0.15, 0.62, 0.06], MAT.FIN);
  // the engraving: a thin plate on the +x face whose local x runs along -z, so the text reads left to right
  const DW = 3.2;
  const DH = 0.78;
  boxes.push({ c: [BODY_HALF + 0.012, (SUB_H + BODY_TOP) / 2 - 0.02, 0.35], x: [0, 0, -DW], y: [0, DH, 0], z: [0.012, 0, 0], mat: MAT.DECAL, seed: 0.5 });
  // capacitors round the edge of the package substrate, as on any processor
  for (let s = 0; s < 4; s++) {
    for (let i = 0; i < 14; i++) {
      const u = -4.6 + (i * 9.2) / 13 + (rand() - 0.5) * 0.12;
      const o = 5.2;
      const [x, z] = s === 0 ? [o, u] : s === 1 ? [-o, u] : s === 2 ? [u, o] : [u, -o];
      if (rand() < 0.2) continue;
      passive(x, z, s >= 2, 0.3, false, SUB_H);
    }
  }
  // the substrate's contacts show as a bright edge
  for (const s of [-1, 1]) {
    pad(s * (SUB_HALF + 0.12), 0, 0.12, 2 * SUB_HALF);
    pad(0, s * (SUB_HALF + 0.12), 2 * SUB_HALF, 0.12);
  }

  // ---------------------------------------------------------------------------------------- traces and token chips
  const traces: Trace[] = [];
  const blocks: Block[] = [];
  const sides: { o: V3; l: V3 }[] = [
    { o: [1, 0, 0], l: [0, 0, 1] },
    { o: [0, 0, 1], l: [1, 0, 0] },
    { o: [-1, 0, 0], l: [0, 0, -1] },
    { o: [0, 0, -1], l: [-1, 0, 0] },
  ];
  const K = 12;
  const TW = 0.11;
  const TH = 0.014;
  // where the token chips stand: on each side the lanes they are on and how far out. They are chosen by eye, for the
  // camera: round the computer and not behind its glass case, where their tops can be read. A phone shows little of the
  // board beside the computer, so there they stand closer.
  const CHIP_LANES: [number, number][][] = [
    [[1, 1.5], [5, 2.2], [9, 1.5]],
    [[1, 0.4], [4, 0.9], [8, 0.6]],
    small ? [[2, 2.6], [5, 1], [8, 3.6]] : [[2, 2.6], [5, 4.6], [8, 6]],
    small ? [[4, 0.5], [6, 7.2], [9, 3]] : [[3, 2.1], [6, 7.2], [9, 3]],
  ];
  const lane = (o: V3, l: V3, k: number) => {
    const t = (k - (K - 1) / 2) * 0.8;
    const S = add(scale(o, SUB_HALF + 0.05), scale(l, t));
    const P1 = add(S, scale(o, 0.9));
    const d = t * 0.95;
    const P2 = add(add(P1, scale(o, Math.abs(d))), scale(l, d));
    return [S, P1, P2];
  };
  const segRect = (a: V3, b: V3, m: number): Rect => [Math.min(a[0], b[0]) - m, Math.min(a[2], b[2]) - m, Math.max(a[0], b[0]) + m, Math.max(a[2], b[2]) + m];
  let blockNo = 0;
  for (const [side, { o, l }] of sides.entries()) {
    // the chips first, so the other traces can keep clear of them
    const plan = new Map<number, { run: number; half: number; qfp: boolean }>();
    const keepOff: Rect[] = [];
    for (const [k, run] of CHIP_LANES[side]) {
      const qfp = rand() < 0.62;
      const half = qfp ? 1.5 + rand() * 0.3 : 1.75 + rand() * 0.25; // big enough to read what their tops show
      plan.set(k, { run, half, qfp });
      const P2 = lane(o, l, k)[2];
      const c = add(P2, scale(o, run + half + 0.3));
      keepOff.push(around(c[0], c[2], half + 0.45, half + 0.45));
    }
    const clear = (r: Rect) => !keepOff.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]);
    for (let k = 0; k < K; k++) {
      const [S, P1, P2] = lane(o, l, k);
      const pl = plan.get(k);
      const pts: V3[] = [S, P1, P2];
      if (pl) pts.push(add(P2, scale(o, pl.run)));
      else {
        let run = 0.8 + rand() * 2.4;
        while (run > 0.3 && !clear(segRect(P2, add(P2, scale(o, run)), 0.3))) run -= 0.2;
        const P3 = add(P2, scale(o, run));
        pts.push(P3);
        if (rand() < 0.45) {
          const s = rand() < 0.5 ? -1 : 1;
          const q = 0.6 + rand() * 0.6;
          const P4 = add(add(P3, scale(o, q)), scale(l, s * q));
          if (clear(segRect(P3, P4, 0.3))) pts.push(P4);
        }
      }
      const segs: Seg[] = [];
      let acc = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const a: V3 = [pts[i][0], TH, pts[i][2]];
        const b: V3 = [pts[i + 1][0], TH, pts[i + 1][2]];
        const idx = bar(a, b, TW, TH, MAT.TRACE);
        const sl = len(sub(b, a));
        segs.push({ a, b, s0: acc, s1: acc + sl, idx });
        take(segRect(a, b, 0.32));
        acc += sl;
      }
      const end = pts[pts.length - 1];
      let block = -1;
      if (pl) {
        const c = add(end, scale(o, pl.half + 0.3));
        const { body, topY } = chip(c[0], c[2], pl.half, pl.qfp, { fan: o, lid: 0.82 });
        take(around(c[0], c[2], pl.half + 0.5, pl.half + 0.5));
        // its status LED, on the board by the corner nearest the processor
        const lp = add(add(c, scale(o, -(pl.half + 0.55))), scale(l, pl.half * 0.72));
        const led = box([lp[0], 0.045, lp[2]], o[0] ? [0.065, 0.045, 0.1] : [0.1, 0.045, 0.065], MAT.EMIT);
        pad(lp[0], lp[2], o[0] ? 0.2 : 0.3, o[0] ? 0.3 : 0.2);
        ink({ t: "text", x: lp[0] + 0.25, z: lp[2] + 0.1, s: `D${++blockNo}`, size: 0.22 });
        block = blocks.push({ c: [c[0], topY, c[2]], half: pl.half, body, led, trace: traces.length }) - 1;
      } else {
        cyl([end[0], 0.016, end[2]], 0.15, 0.016, MAT.VIA);
        cyl([end[0], 0.017, end[2]], 0.06, 0.017, MAT.HOLE);
        take(around(end[0], end[2], 0.4, 0.4));
      }
      traces.push({ segs, len: acc, hue: rand(), block });
    }
  }

  // ---------------------------------------------------------------------------------------- power stages in the corners
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const P = (u: number, v: number): [number, number] => [sx * u, sz * v];
      const choke = (u: number, v: number) => {
        const [x, z] = P(u, v);
        box([x, 0.34, z], [0.42, 0.34, 0.42], MAT.FERRITE);
        pad(x - 0.3, z, 0.22, 0.7);
        pad(x + 0.3, z, 0.22, 0.7);
        ink({ t: "rect", x, z, w: 1.0, h: 1.0, lw: 0.035 });
      };
      const can = (u: number, v: number) => {
        const [x, z] = P(u, v);
        box([x, 0.02, z], [0.32, 0.02, 0.32], MAT.PLASTIC);
        cyl([x, 0.04 + 0.36, z], 0.29, 0.36, MAT.CAP);
        ink({ t: "dot", x, z, r: 0.38, ring: 0.03 });
      };
      const fet = (u: number, v: number) => {
        const [x, z] = P(u, v);
        box([x, 0.06, z], [0.26, 0.06, 0.22], MAT.BLOCK);
        pad(x, z + 0.3 * sz, 0.5, 0.12);
        pad(x, z - 0.28 * sz, 0.56, 0.3);
      };
      for (let i = 0; i < 4; i++) choke(10.9 + i * 1.05, 10.9);
      for (let i = 1; i < 4; i++) choke(10.9, 10.9 + i * 1.05);
      for (let i = 0; i < 4; i++) can(12.3 + i * 0.78, 12.2);
      for (let i = 1; i < 4; i++) can(12.3, 12.2 + i * 0.78);
      for (let i = 0; i < 3; i++) fet(13.25 + i * 0.75, 13.3);
      for (let i = 0; i < 2; i++) fet(13.35, 14.05 + i * 0.75);
      const [lx, lz] = P(10.4, 15.6);
      ink({ t: "text", x: lx - (sx > 0 ? 0 : 1.2), z: lz, s: des("L"), size: 0.3 });
      // a status LED by each stage
      const [ex, ez] = P(14.9, 14.9);
      lit(0, box([ex, 0.045, ez], [0.1, 0.045, 0.065], MAT.EMIT), 0.05 + rand() * 0.25, 0.9);
      take([Math.min(sx * 10.3, sx * 16), Math.min(sz * 10.3, sz * 16), Math.max(sx * 10.3, sx * 16), Math.max(sz * 10.3, sz * 16)]);
    }

  // ---------------------------------------------------------------------------------------- the rest of the board
  const modules: ((x: number, z: number, rot: boolean) => Rect | null)[] = [];
  // a chip with its decoupling capacitors
  const icMod = (x: number, z: number) => {
    const half = 0.6 + rand() * 0.9;
    const r = around(x, z, half + 1.0, half + 1.0);
    if (!free(r)) return null;
    chip(x, z, half, rand() < 0.6);
    for (let i = 0; i < 3 + Math.floor(rand() * 3); i++) {
      const s = rand() < 0.5 ? -1 : 1;
      const u = (rand() - 0.5) * 2 * half;
      if (rand() < 0.5) passive(x + s * (half + 0.72), z + u, false);
      else passive(x + u, z + s * (half + 0.72), true);
    }
    return r;
  };
  modules.push(icMod, icMod, icMod);
  // electrolytic capacitors in a row
  modules.push((x, z, rot) => {
    const n = 2 + Math.floor(rand() * 3);
    const rr = 0.42 + rand() * 0.18;
    const h = 0.9 + rand() * 0.7;
    const step = 2 * rr + 0.28;
    const L = (n - 1) * step;
    const r = rot ? around(x, z, rr + 0.3, L / 2 + rr + 0.3) : around(x, z, L / 2 + rr + 0.3, rr + 0.3);
    if (!free(r)) return null;
    for (let i = 0; i < n; i++) {
      const u = -L / 2 + i * step;
      const [cx, cz] = rot ? [x, z + u] : [x + u, z];
      box([cx, 0.025, cz], [rr + 0.04, 0.025, rr + 0.04], MAT.PLASTIC);
      cyl([cx, 0.05 + h / 2, cz], rr, h / 2, MAT.CAP);
      ink({ t: "dot", x: cx, z: cz, r: rr + 0.12, ring: 0.035 });
    }
    ink({ t: "text", x: r[0], z: r[1] - 0.15, s: des("C"), size: 0.3 });
    return r;
  });
  // a pin header
  modules.push((x, z, rot) => {
    const n = 4 + Math.floor(rand() * 8);
    const rows = rand() < 0.6 ? 2 : 1;
    const p = 0.254;
    const L = n * p;
    const W = rows * p;
    const r = rot ? around(x, z, W / 2 + 0.3, L / 2 + 0.3) : around(x, z, L / 2 + 0.3, W / 2 + 0.3);
    if (!free(r)) return null;
    box([x, 0.12, z], rot ? [W / 2, 0.12, L / 2] : [L / 2, 0.12, W / 2], MAT.PLASTIC);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < rows; j++) {
        const u = -L / 2 + p / 2 + i * p;
        const v = -W / 2 + p / 2 + j * p;
        const [cx, cz] = rot ? [x + v, z + u] : [x + u, z + v];
        box([cx, 0.24 + 0.3, cz], [0.032, 0.3, 0.032], MAT.TRACE);
      }
    ink({ t: "rect", x, z, w: r[2] - r[0] - 0.4, h: r[3] - r[1] - 0.4, lw: 0.035 });
    ink({ t: "text", x: r[0] + 0.1, z: r[1] - 0.12, s: des("J"), size: 0.3 });
    return r;
  });
  // a finned heatsink over a chip
  modules.push((x, z) => {
    const s = 1.2 + rand() * 0.7;
    const r = around(x, z, s + 0.5, s + 0.5);
    if (!free(r)) return null;
    box([x, 0.06, z], [s * 0.85, 0.06, s * 0.85], MAT.SUBSTRATE);
    box([x, 0.12 + 0.07, z], [s, 0.07, s], MAT.FIN);
    const n = 9;
    for (let i = 0; i < n; i++) box([x - s + 0.05 + (i * (2 * s - 0.1)) / (n - 1), 0.26 + 0.45, z], [0.045, 0.45, s], MAT.FIN);
    ink({ t: "rect", x, z, w: 2 * s + 0.6, h: 2 * s + 0.6, lw: 0.04 });
    ink({ t: "text", x: x - s - 0.2, z: z - s - 0.55, s: des("U"), size: 0.32 });
    return r;
  });
  // a row of resistors or capacitors
  const rowMod = (x: number, z: number, rot: boolean) => {
    const n = 5 + Math.floor(rand() * 6);
    const res = rand() < 0.5;
    const p = 0.32;
    const L = (n - 1) * p;
    const r = rot ? around(x, z, 0.5, L / 2 + 0.35) : around(x, z, L / 2 + 0.35, 0.5);
    if (!free(r)) return null;
    for (let i = 0; i < n; i++) {
      const u = -L / 2 + i * p;
      if (rot) passive(x, z + u, true, 0.4, res);
      else passive(x + u, z, false, 0.4, res);
    }
    ink({ t: "text", x: r[0], z: r[1] - 0.1, s: des(res ? "R" : "C"), size: 0.26 });
    return r;
  };
  modules.push(rowMod, rowMod);
  // a crystal in its can, with its two capacitors
  modules.push((x, z) => {
    const r = around(x, z, 0.9, 0.7);
    if (!free(r)) return null;
    box([x, 0.13, z], [0.55, 0.13, 0.22], MAT.LID);
    pad(x - 0.62, z, 0.2, 0.36);
    pad(x + 0.62, z, 0.2, 0.36);
    passive(x - 0.35, z + 0.48, true, 0.34);
    passive(x + 0.35, z + 0.48, true, 0.34);
    ink({ t: "text", x: x - 0.6, z: z - 0.42, s: des("Y"), size: 0.24 });
    return r;
  });
  // a long slot connector
  modules.push((x, z, rot) => {
    const L = 3.5 + rand() * 3;
    const r = rot ? around(x, z, 0.75, L + 0.6) : around(x, z, L + 0.6, 0.75);
    if (!free(r)) return null;
    box([x, 0.38, z], rot ? [0.36, 0.38, L] : [L, 0.38, 0.36], MAT.PLASTIC);
    box([x, 0.765, z], rot ? [0.09, 0.006, L - 0.35] : [L - 0.35, 0.006, 0.09], MAT.HOLE);
    for (const s of [-1, 1]) {
      const [lx, lz] = rot ? [x, z + s * (L + 0.18)] : [x + s * (L + 0.18), z];
      box([lx, 0.45, lz], rot ? [0.3, 0.45, 0.18] : [0.18, 0.45, 0.3], MAT.FERRITE);
    }
    ink({ t: "text", x: r[0], z: r[1] - 0.12, s: des("J"), size: 0.3 });
    return r;
  });
  // a little transistor
  modules.push((x, z) => {
    const r = around(x, z, 0.45, 0.45);
    if (!free(r)) return null;
    box([x, 0.07, z], [0.22, 0.06, 0.14], MAT.BLOCK);
    for (const [dx, dz] of [
      [-0.12, 0.2],
      [0.12, 0.2],
      [0, -0.2],
    ])
      boxPin([x + dx, 0.025, z + dz], [0.035, 0.025, 0.07]);
    ink({ t: "text", x: x - 0.3, z: z - 0.32, s: des("Q"), size: 0.2 });
    return r;
  });

  for (let tries = 0, placed = 0; tries < 1200 && placed < 95; tries++) {
    const a = rand() * Math.PI * 2;
    const rr = 7.5 + Math.sqrt(rand()) * 33;
    const x = Math.round(Math.cos(a) * rr * 10) / 10;
    const z = Math.round(Math.sin(a) * rr * 10) / 10;
    const r = pick(modules)(x, z, rand() < 0.5);
    if (r) {
      take([r[0] - 0.15, r[1] - 0.15, r[2] + 0.15, r[3] + 0.15]);
      placed++;
    }
  }

  // buses: bundles of copper under the mask, with 45° bends, wherever there is room
  for (let tries = 0; tries < 240; tries++) {
    const a = rand() * Math.PI * 2;
    const rr = 7 + Math.sqrt(rand()) * 23;
    let p: [number, number] = [Math.cos(a) * rr, Math.sin(a) * rr];
    const m = 3 + Math.floor(rand() * 7);
    const sp = 0.2;
    const half = ((m - 1) * sp) / 2 + 0.15;
    let dir: [number, number] = pick<[number, number]>([
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]);
    const pts: [number, number][] = [p];
    const rects: Rect[] = [];
    for (let s = 0; s < 4; s++) {
      const diag = s % 2 === 1;
      const turn = rand() < 0.5 ? 1 : -1;
      const d: [number, number] = diag ? [(dir[0] - turn * dir[1]) * Math.SQRT1_2, (dir[1] + turn * dir[0]) * Math.SQRT1_2] : dir;
      const L = diag ? 0.6 + rand() * 1.8 : 1.2 + rand() * 4.5;
      const q: [number, number] = [p[0] + d[0] * L, p[1] + d[1] * L];
      const r: Rect = [Math.min(p[0], q[0]) - half, Math.min(p[1], q[1]) - half, Math.max(p[0], q[0]) + half, Math.max(p[1], q[1]) + half];
      if (!free(r) || Math.abs(q[0]) > PRINT_R - 1 || Math.abs(q[1]) > PRINT_R - 1) break;
      rects.push(r);
      pts.push(q);
      p = q;
      if (diag) dir = rand() < 0.6 ? dir : [-turn * dir[1], turn * dir[0]];
      else dir = d;
    }
    if (pts.length < 3) continue;
    rects.forEach(take);
    for (let j = 0; j < m; j++) {
      const line = offset(pts, (j - (m - 1) / 2) * sp);
      cu({ t: "line", pts: line, w: 0.07 });
      const e = line[line.length - 1];
      const st = (j % 2) * 0.22;
      const f = line[line.length - 2];
      const dl = Math.hypot(e[0] - f[0], e[1] - f[1]) || 1;
      const vx = e[0] + ((e[0] - f[0]) / dl) * st;
      const vz = e[1] + ((e[1] - f[1]) / dl) * st;
      cu({ t: "line", pts: [e, [vx, vz]], w: 0.07 });
      cu({ t: "dot", x: vx, z: vz, r: 0.08, ring: 0.03 });
    }
  }

  // single parts and test points in what is left
  for (let tries = 0; tries < 1000; tries++) {
    const a = rand() * Math.PI * 2;
    const rr = 7 + Math.sqrt(rand()) * 27;
    const x = Math.cos(a) * rr;
    const z = Math.sin(a) * rr;
    const r = around(x, z, 0.45, 0.45);
    if (!free(r)) continue;
    take(r);
    const u = rand();
    if (u < 0.55) passive(x, z, rand() < 0.5, 0.4, rand() < 0.4);
    else if (u < 0.7) {
      passive(x - 0.18, z, false, 0.32);
      passive(x + 0.18, z, false, 0.32);
    } else if (u < 0.88) {
      print.gold.push({ t: "dot", x, z, r: 0.11 });
      ink({ t: "dot", x, z, r: 0.2, ring: 0.025 });
    } else print.copper.push({ t: "dot", x, z, r: 0.09, ring: 0.03 });
  }
  // mounting holes and fiducials
  for (const [x, z] of [
    [-23, -23],
    [23, -23],
    [-23, 23],
    [23, 23],
  ] as [number, number][]) {
    print.gold.push({ t: "dot", x, z, r: 0.75, ring: 0.32 });
    cyl([x, 0.002, z], 0.5, 0.002, MAT.HOLE);
  }
  for (const [x, z] of [
    [-8.4, -7.2],
    [7.8, 8.6],
  ] as [number, number][]) {
    print.gold.push({ t: "dot", x, z, r: 0.13 });
    ink({ t: "dot", x, z, r: 0.34, ring: 0.03 });
  }
  // the board's own marking, on the free diagonal in front of the processor
  ink({ t: "text", x: 6.6, z: 7.35, s: "XLAUNCH", size: 0.46 });
  ink({ t: "text", x: 6.6, z: 7.95, s: "XL-196  REV 2.0", size: 0.28 });

  // ---------------------------------------------------------------------------------------- the glass case
  const cy = (LID_TOP + CUBE_TOP) / 2;
  const glass: Inst[] = [{ c: [0, cy, 0], x: [CUBE_HALF, 0, 0], y: [0, (CUBE_TOP - LID_TOP) / 2, 0], z: [0, 0, CUBE_HALF], mat: MAT.GLASS, seed: 0 }];
  // its machined frame on the lid, with a strip of LEDs inside that lights the rocket from below
  const FH = 0.24;
  const FO = CUBE_HALF + 0.12;
  for (const s of [-1, 1]) {
    box([s * (FO - 0.1), LID_TOP + FH / 2, 0], [0.1, FH / 2, FO], MAT.FIN);
    box([0, LID_TOP + FH / 2, s * (FO - 0.1)], [FO - 0.2, FH / 2, 0.1], MAT.FIN);
  }
  const LI = CUBE_HALF - 0.035;
  for (const s of [-1, 1]) {
    lit(0, box([s * LI, LID_TOP + 0.1, 0], [0.012, 0.03, LI - 0.05], MAT.EMIT), 0.22, 1.6);
    lit(0, box([0, LID_TOP + 0.1, s * LI], [LI - 0.05, 0.03, 0.012], MAT.EMIT), 0.22, 1.6);
  }
  const lowCyls = cyls.length;

  // ---------------------------------------------------------------------------------------- the launch pad
  // A round pad on the lid under the rocket: a dark deck in a steel rim, four clamps and a ring of lights.
  cyl([0, LID_TOP + 0.05, 0], 2.62, 0.05, MAT.STEEL);
  cyl([0, LID_TOP + 0.07, 0], 2.5, 0.07, MAT.BODY);
  cyl([0, LID_TOP + 0.085, 0], 1.18, 0.085, MAT.FIN);
  cyl([0, LID_TOP + 0.1, 0], 1.06, 0.1, MAT.HOLE);
  const LIGHTS = 28;
  for (let i = 0; i < LIGHTS; i++) {
    const a = (i / LIGHTS) * Math.PI * 2;
    const [c, n] = [Math.cos(a), Math.sin(a)];
    const r = 2.05;
    const idx = boxes.push({ c: [c * r, LID_TOP + 0.15, n * r], x: [c * 0.05, 0, n * 0.05], y: [0, 0.03, 0], z: [-n * 0.15, 0, c * 0.15], mat: MAT.EMIT, seed: rand() }) - 1;
    lit(0, idx, 0.04, 1.5, a);
  }
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    const [c, n] = [Math.cos(a), Math.sin(a)];
    const arm = (r: number, h: number, l: number, t: number, w: number) =>
      boxes.push({ c: [c * r, LID_TOP + 0.14 + h, n * r], x: [c * l, 0, n * l], y: [0, t, 0], z: [-n * w, 0, c * w], mat: MAT.FIN, seed: rand() });
    arm(2.72, 0.1, 0.34, 0.1, 0.17);
    arm(2.5, 0.27, 0.1, 0.17, 0.12);
  }

  return {
    boxes,
    cyls,
    glass,
    traces,
    blocks,
    glow,
    rocket: { c: [0, cy + 0.15, 0], r: 3.2 },
    shellBox: { base: LID_TOP, top: CUBE_TOP },
    decal: [DW * 2, DH * 2],
    lowCyls,
    print,
    printR: PRINT_R,
    lidHalf: LID_HALF,
  };
}

/** A polyline moved sideways by d, its corners mitred. */
function offset(pts: [number, number][], d: number): [number, number][] {
  const nrm = (a: [number, number], b: [number, number]): [number, number] => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
  };
  return pts.map((p, i) => {
    const n0 = i > 0 ? nrm(pts[i - 1], p) : nrm(p, pts[i + 1]);
    const n1 = i < pts.length - 1 ? nrm(p, pts[i + 1]) : n0;
    const m: [number, number] = [n0[0] + n1[0], n0[1] + n1[1]];
    const ml = Math.hypot(m[0], m[1]) || 1;
    const k = d / Math.max(0.5, (m[0] * n0[0] + m[1] * n0[1]) / ml);
    return [p[0] + (m[0] / ml) * k, p[1] + (m[1] / ml) * k];
  });
}
