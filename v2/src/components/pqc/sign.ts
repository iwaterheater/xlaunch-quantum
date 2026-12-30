// What the processor's side says, and how one inscription turns into the next.
//
// ML-DSA, the signature a launch gets, rests on lattices: points on a skewed grid, each known only up to a small error,
// where nobody can find the right one, a quantum computer included. The change shows that. Signals run in along the traces,
// the old words come apart into points, the points gather into such a lattice over the processor and their errors shrink,
// a path through it lights up, and it falls back onto the plate as the new words. Meanwhile the digits of a signature run
// over the plate. A new figure under the same words only sweeps across.

import { MARK_PATHS, MARK_VIEW } from "@/components/brand/mark-shape";
import { program, type M4, type Program, type V3 } from "./gl";
import { LATTICE_FS, LATTICE_VS, LINK_VS, SIGN_CELLS } from "./shaders";

export interface Sign {
  /** The big line, and one or two small ones under it. */
  big: string;
  small: string[];
  /** The rocket mark in front of the big line. */
  mark?: boolean;
  /** How long it stays before the next one takes over, seconds. */
  hold: number;
}

/** The plate it is written on: its middle, half its width (the way the words run), half its height, and its front. */
export interface Plate {
  c: V3;
  x: V3;
  y: V3;
  n: V3;
}

/** How an inscription changes: the whole show, a sweep for a new figure, or a plain fade for reduced motion. */
const enum How {
  Lattice = 1,
  Sweep = 2,
  Fade = 3,
}
/** How long the signals run before the words start to go. */
const LEAD = 0.7;
/** When the words leave the plate and the new ones come: from, and how long it takes across the plate. Seconds. */
const TIMES: Record<How, { at: [number, number, number, number]; len: number }> = {
  [How.Lattice]: { at: [0, 0.35, 1.75, 0.45], len: LEAD + 3.1 },
  [How.Sweep]: { at: [0.02, 0.3, 0.2, 0.3], len: 1.4 },
  [How.Fade]: { at: [0, 0, 0, 0], len: 0.6 },
};
/** When the path through the lattice is found, seconds after the words start to go. */
const FOUND = 1.45;
/** Where the lattice hangs and how far apart its points are, in scene units, and how far it turns meanwhile, radians. */
export const LATTICE = { c: [6.2, 6.2, -1] as V3, s: 1.1, turn: 0.6 };

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

export class SignPlate {
  /** 1 at the moment the path is found, then fading: the case and its frame light up with it. */
  surge = 0;

  private list: Sign[] = [];
  private font = "";
  private i = 0;
  private until = 5;
  private shown = "";
  private stale = false;
  /** Where along the plate the words begin, 0 to 1. */
  private left = 0.24;
  /** The layer that holds what is written now; the other one gets the next. */
  private layer = 0;
  private at = -1;
  private how: How = How.Sweep;
  private t = 0;
  private solved = false;
  private tex: WebGLTexture;
  private cv = document.createElement("canvas");
  private tiny = document.createElement("canvas");
  private cells: [number, number][] = [];
  private points: Program;
  private links: Program;
  private pointsVao: WebGLVertexArrayObject;
  private pointsBuf: WebGLBuffer;
  private linksVao: WebGLVertexArrayObject;
  private nLinks: number;
  private nPath: number;
  private nodes: V3[] = [];
  private readonly n: number;

  constructor(
    private gl: WebGL2RenderingContext,
    private plate: Plate,
    small: boolean,
    private reduced: boolean,
  ) {
    this.n = small ? 420 : 760;
    this.cv.width = small ? 512 : 1024;
    this.cv.height = this.cv.width / 4;
    [this.tiny.width, this.tiny.height] = SIGN_CELLS;
    this.tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.log2(this.cv.width) + 1, gl.RGBA8, this.cv.width, this.cv.height, 3);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
    if (aniso) gl.texParameterf(gl.TEXTURE_2D_ARRAY, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    this.paintDigits();
    this.upload(2);

    // the lattice: 6 by 4 by 3 points, the lines between neighbours, and the path that is found through it
    const [I, J, K] = [6, 4, 3];
    const id = (i: number, j: number, k: number) => (i * J + j) * K + k;
    for (let i = 0; i < I; i++) for (let j = 0; j < J; j++) for (let k = 0; k < K; k++) this.nodes.push([i - (I - 1) / 2, j - (J - 1) / 2, k - (K - 1) / 2]);
    const seg: number[] = [];
    const link = (a: number, b: number) => seg.push(...this.nodes[a], -1, ...this.nodes[b], -1);
    for (let i = 0; i < I; i++)
      for (let j = 0; j < J; j++)
        for (let k = 0; k < K; k++) {
          if (i + 1 < I) link(id(i, j, k), id(i + 1, j, k));
          if (j + 1 < J) link(id(i, j, k), id(i, j + 1, k));
          if (k + 1 < K) link(id(i, j, k), id(i, j, k + 1));
        }
    this.nLinks = seg.length / 4;
    // the path is a row of glowing points; seen from the camera it climbs the way a price would
    const path = [id(0, 0, 0), id(1, 1, 0), id(2, 0, 1), id(3, 2, 1), id(3, 1, 2), id(5, 3, 2)].map((n) => this.nodes[n]);
    const STEPS = 40;
    this.nPath = (path.length - 1) * STEPS + 1;
    for (let n = 0; n < this.nPath; n++) {
      const k = Math.min(Math.floor(n / STEPS), path.length - 2);
      const u = n / STEPS - k;
      const [a, b] = [path[k], path[k + 1]];
      seg.push(a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u, n / (this.nPath - 1));
    }

    this.points = program(gl, LATTICE_VS, LATTICE_FS);
    this.links = program(gl, LINK_VS, LATTICE_FS);
    this.pointsVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.pointsVao);
    this.pointsBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.pointsBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.n * 32, gl.DYNAMIC_DRAW);
    [2, 2, 4].forEach((size, k) => {
      gl.enableVertexAttribArray(k);
      gl.vertexAttribPointer(k, size, gl.FLOAT, false, 32, k * 8);
    });
    this.linksVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.linksVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(seg), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 16, 12);
    gl.bindVertexArray(null);
  }

  dispose() {
    this.gl.deleteTexture(this.tex);
    this.gl.deleteProgram(this.points.p);
    this.gl.deleteProgram(this.links.p);
  }

  /** What the plate says, in turns. The first one is there from the start. */
  set(list: Sign[], font: string) {
    this.list = list;
    this.font = font;
    this.i = Math.min(this.i, list.length - 1);
    if (!this.shown && list.length) this.write(this.layer);
  }

  /** Writes the words again, once their font has come. */
  refresh() {
    this.stale = true;
  }

  /** Where a spot on the plate is, across and down it, 0 to 1 each. */
  spot(u: number, v: number): V3 {
    const { c, x, y } = this.plate;
    return [0, 1, 2].map((k) => c[k] + (2 * u - 1) * x[k] + (1 - 2 * v) * y[k]) as V3;
  }

  /** Something on the page covers the plate from its near end up to here, 0 to 1: the words start past it. The small
   *  moves of the camera do not count. */
  clear(covered: number) {
    const left = clamp(covered + 0.02, 0.24, 0.5);
    if (left < this.left + 0.01 && left > this.left - 0.06) return;
    this.left = left;
    this.stale = true;
  }

  private key = (s: Sign) => [s.big, ...s.small].join("\n");

  /** Moves on; true when a whole change starts now, and the signals should run in. */
  tick(t: number, dt: number): boolean {
    this.t = t;
    this.surge *= Math.exp(-dt / 0.55);
    if (this.at >= 0) {
      if (this.how === How.Lattice && !this.solved && this.clock() > FOUND) {
        this.solved = true;
        this.surge = 1;
      }
      if (t - this.at < TIMES[this.how].len) return false;
      this.layer = 1 - this.layer;
      this.at = -1;
    }
    if (!this.list.length) return false;
    if (this.stale) this.write(this.layer);
    let next = false;
    if (this.list.length > 1 && t > this.until) {
      this.i = (this.i + 1) % this.list.length;
      next = true;
    }
    const sign = this.list[this.i];
    if (this.key(sign) === this.shown) {
      if (next) this.until = t + sign.hold;
      return false;
    }
    this.how = this.reduced ? How.Fade : next ? How.Lattice : How.Sweep;
    const from = this.cells;
    this.write(1 - this.layer);
    if (this.how === How.Lattice) this.deal(from, this.cells);
    this.at = t;
    this.solved = false;
    if (next) this.until = t + TIMES[this.how].len + sign.hold;
    return this.how === How.Lattice;
  }

  // ------------------------------------------------------------------------------------------ painting

  /** The current inscription into a layer: red is where there is ink, green how white it is. */
  private write(layer: number) {
    const s = this.list[this.i];
    this.shown = this.key(s);
    this.stale = false;
    this.paint(this.cv, s);
    this.upload(layer);
    // the spots its points come from or go to
    this.paint(this.tiny, s);
    const [w, h] = SIGN_CELLS;
    const px = this.tiny.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, w, h).data;
    this.cells = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (px[(y * w + x) * 4] > 110) this.cells.push([(x + 0.5) / w, (y + 0.5) / h]);
  }

  private upload(layer: number) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, this.cv.width, this.cv.height, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.cv);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  }

  private paint(cv: HTMLCanvasElement, s: Sign) {
    const x = cv.getContext("2d", { willReadFrequently: cv === this.tiny })!;
    // drawn in units of the plate's height, which the picture is a little taller than
    const H = 100;
    const W = (H * Math.hypot(...this.plate.x)) / Math.hypot(...this.plate.y);
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.fillStyle = "#000";
    x.fillRect(0, 0, cv.width, cv.height);
    x.setTransform(cv.width / W, 0, 0, cv.height / H, 0, 0);
    x.textBaseline = "alphabetic";
    const type = (size: number, weight: number, space: number) => {
      x.font = `${weight} ${size}px ${this.font}`;
      x.letterSpacing = `${space}px`;
    };
    // the big line sets the size of the whole, and a small one that is too long for it is written smaller
    const two = s.small.length > 1;
    const big: [number, number, number] = two ? [44, 750, -1.4] : [58, 780, -2];
    const mark = s.mark ? 53 : 0;
    type(...big);
    const k = Math.min(1, (W * (0.98 - this.left)) / (mark + x.measureText(s.big).width));
    const room = (W * (0.98 - this.left)) / k;
    x.translate(W * this.left, H / 2);
    x.scale(k, k);
    x.translate(0, -H / 2);
    x.fillStyle = two ? "#f00" : "#ff0";
    x.fillText(s.big, mark, two ? 44 : 52);
    x.fillStyle = "#f00";
    s.small.forEach((l, i) => {
      const [size, weight, space] = two ? [16.5, 650, 0.6] : [21, 700, 0.8];
      type(size, weight, space);
      const f = Math.min(1, room / x.measureText(l).width);
      if (f < 1) type(size * f, weight, space * f);
      x.fillText(l, 0, two ? 67 + i * 20 : 81);
    });
    x.letterSpacing = "0px";
    if (!mark) return;
    x.translate(-3, 5);
    x.scale(50 / MARK_VIEW[2], 50 / MARK_VIEW[3]);
    x.translate(-MARK_VIEW[0], -MARK_VIEW[1]);
    for (const [part, d] of MARK_PATHS) {
      x.fillStyle = part === "fins" ? "#f00" : "#ff0";
      x.fill(new Path2D(d));
    }
  }

  /** The sixteen digits the plate counts through, side by side. */
  private paintDigits() {
    const x = this.cv.getContext("2d")!;
    const [w, h] = [this.cv.width / 16, this.cv.height];
    x.fillStyle = "#000";
    x.fillRect(0, 0, this.cv.width, h);
    x.fillStyle = "#f00";
    x.textAlign = "center";
    x.textBaseline = "middle";
    x.font = `700 ${w * 1.45}px ui-monospace, Menlo, Consolas, monospace`;
    for (let i = 0; i < 16; i++) x.fillText(i.toString(16).toUpperCase(), (i + 0.5) * w, h / 2);
    x.textAlign = "left";
  }

  // ------------------------------------------------------------------------------------------ the lattice

  /** Gives every point a spot of the old words to leave, one of the new to reach, and a place in the lattice. */
  private deal(from: [number, number][], to: [number, number][]) {
    const pick = (list: [number, number][]) => {
      const a = list.slice();
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a.length ? a : [[0.5, 0.5] as [number, number]];
    };
    // both in reading order, so that the points keep to their side of the plate
    const some = (list: [number, number][]) => Array.from({ length: this.n }, (_, i) => list[i % list.length]).sort((a, b) => a[0] - b[0]);
    const a = some(pick(from));
    const b = some(pick(to));
    const nodes = this.nodes.slice().sort((p, q) => p[0] - q[0]);
    const data = new Float32Array(this.n * 8);
    for (let i = 0; i < this.n; i++) {
      const near = Math.floor(((i + Math.random() * this.n * 0.25) / (this.n * 1.25)) * nodes.length);
      data.set([...a[i], ...b[i], ...nodes[Math.min(near, nodes.length - 1)], Math.random()], i * 8);
    }
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.pointsBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
  }

  /** Seconds since the old words started to go; below zero while the signals are still on their way. */
  private clock() {
    return this.at < 0 ? -9 : this.t - this.at - (this.how === How.Lattice ? LEAD : 0);
  }

  /** How strongly the change lights what is round the plate, 0..1, and round the lattice. */
  light(): { plate: number; lattice: number } {
    const c = this.clock();
    if (c < 0 || this.how !== How.Lattice) return { plate: 0, lattice: 0 };
    return { plate: smooth(0, 0.15, c) * (1 - smooth(0.5, 0.9, c)) + smooth(1.75, 1.95, c) * (1 - smooth(2.3, 2.9, c)), lattice: smooth(0.5, 1.1, c) * (1 - smooth(1.75, 2.1, c)) + this.surge * 0.8 };
  }

  /** For the main pass, which draws the plate itself. */
  uniforms(u: Program["u"]) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex);
    gl.uniform1i(u.uSignTex, 5);
    gl.uniform3f(u.uSign, this.layer, this.clock(), this.at < 0 ? 0 : this.how);
    gl.uniform4fv(u.uSignAt, TIMES[this.how].at);
  }

  /** The points and the lines between them, added over the scene. Their distance goes into alpha, so the lens keeps them
   *  sharp. */
  draw(vp: M4, pxs: number, focus: number, glow: number) {
    const c = this.clock();
    if (c < 0 || c > 2.45 || this.how !== How.Lattice) return;
    const gl = this.gl;
    const S = this.plate;
    const { c: o, s, turn } = LATTICE;
    // from a place on the plate (across, down) to the scene, a hair in front of it
    const corner = [0, 1, 2].map((k) => S.c[k] - S.x[k] + S.y[k] + S.n[k] * 0.04);
    const plate = new Float32Array([...S.x.map((v) => 2 * v), 0, ...S.y.map((v) => -2 * v), 0, ...S.n, 0, ...corner, 1]);
    // the lattice's own axes are skewed, as they are in the mathematics; it turns slowly about the upright
    const a = (c / 2.4 - 0.5) * turn;
    const [co, si] = [Math.cos(a), Math.sin(a)];
    const axis = (v: V3): number[] => [(v[0] * co + v[2] * si) * s, v[1] * s, (-v[0] * si + v[2] * co) * s, 0];
    const lat = new Float32Array([...axis([0, 0.1, -1.12]), ...axis([0.12, 1, -0.3]), ...axis([1.05, 0.12, 0.2]), o[0], o[1], o[2], 1]);
    gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ONE, gl.ZERO);
    gl.colorMask(true, true, true, true);
    const use = (P: Program) => {
      gl.useProgram(P.p);
      gl.uniformMatrix4fv(P.u.uVP, false, vp);
      gl.uniformMatrix4fv(P.u.uLattice, false, lat);
      gl.uniform1f(P.u.uT, c);
      gl.uniform1f(P.u.uPxs, pxs);
      gl.uniform1f(P.u.uGlow, glow);
      gl.uniform1f(P.u.uFocus, focus);
      gl.uniform1f(P.u.uRound, 1);
    };
    use(this.links);
    gl.uniform1f(this.links.u.uFound, FOUND);
    gl.bindVertexArray(this.linksVao);
    gl.drawArrays(gl.POINTS, this.nLinks, this.nPath);
    gl.uniform1f(this.links.u.uRound, 0);
    gl.drawArrays(gl.LINES, 0, this.nLinks);
    use(this.points);
    gl.uniformMatrix4fv(this.points.u.uPlate, false, plate);
    gl.uniform4fv(this.points.u.uSignAt, TIMES[this.how].at);
    gl.bindVertexArray(this.pointsVao);
    gl.drawArrays(gl.POINTS, 0, this.n);
    gl.colorMask(true, true, true, false);
    gl.blendFunc(gl.ONE, gl.ONE);
  }
}
