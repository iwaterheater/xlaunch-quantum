// The launch computer's renderer. Framework-free: the React wrapper owns the loop, the tokens and the overlays.
//
// Each frame: the camera eases in and follows the pointer; signals run along the silver traces. A trade lights the top of
// its token's chip as a display (face.ts) and runs from there into the processor, which is the launch pad: a buy fires
// the engines of the XLaunch rocket in the glass case and it climbs, a sell flashes it red and it sinks a little; it
// springs back to its hover either way. The processor's side changes what it says (sign.ts). Then one lit,
// shadowed, ambient-occluded, multisampled HDR pass, the glass case over it, bloom, and a lens pass with depth of field,
// tone mapping and grain. The look aims at a product photograph: real metals, a studio to reflect, and colour only where
// something is actually lit.

import {
  add,
  boxMesh,
  colorTarget,
  cylinderMesh,
  freeTarget,
  lerp3,
  lookAt,
  mul,
  norm,
  ortho,
  perspective,
  program,
  project,
  texture,
  type M4,
  type Mesh,
  type Program,
  type Target,
  type V3,
} from "./gl";
import { paintPrint } from "./board";
import { buildRocket, JETS, NOSE } from "./rocket";
import { buildPqc, type Inst, type Kind, type PqcScene } from "./scene";
import { LATTICE, SignPlate, type Sign } from "./sign";
import {
  CHIPS,
  COMP_FS,
  DOWN_FS,
  GLASS_FS,
  MAIN_FS,
  MAIN_VS,
  MAT,
  PRE_FS,
  QUAD_VS,
  ROCKET_FS,
  ROCKET_VS,
  SHADOW_FS,
  SHADOW_VS,
  SPRITE_FS,
  SPRITE_VS,
  UP_FS,
} from "./shaders";

/** The rocket's half-size in scene units (the case is 7 tall). */
const SIZE = 3.35;
/** How long a chip shows a trade, in seconds; it then takes most of another to go out. */
const SHOWN = 3.2;
/** Room for glowing points: the flames, the sparks and the signals' comets. */
const SPRITES = 1200;

export type RGB = [number, number, number];

/** What sits on a component: 0 nothing, 1 a token, 2 one that has graduated. */
export interface BlockState {
  kind: 0 | 1 | 2;
  rank: number;
}

interface Batch {
  vao: WebGLVertexArrayObject;
  n: number;
  count: number;
  ibuf: WebGLBuffer;
  ebuf: WebGLBuffer;
  emit: Float32Array;
}

interface Pulse {
  trace: number;
  p: number; // head position along the trace
  dir: 1 | -1; // out of the processor, or into it
  speed: number;
  col: RGB;
  k: number;
  fire: 0 | 1 | 2; // on arrival: nothing, a buy, a sell
}

interface Mote {
  p: V3;
  v: V3;
  life: number;
  max: number;
  col: RGB;
  size: number;
}

const DEG = Math.PI / 180;
const SHADOW_SZ = 2048;
const HEIGHT_EXT = 30; // the height map covers x, z in [-30, 30]
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const eio = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const hexLin = (h: string): RGB => {
  const n = parseInt(h.slice(1), 16);
  return [Math.pow(((n >> 16) & 255) / 255, 2.2), Math.pow(((n >> 8) & 255) / 255, 2.2), Math.pow((n & 255) / 255, 2.2)];
};
const aces = (x: number) => clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0, 1);
/** The scene value that comes out of the lens pass as exactly this page colour. */
const unTone = (srgb: number, exposure: number) => {
  const target = Math.pow(srgb, 2.2);
  let lo = 0;
  let hi = 64;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (aces(mid) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2 / exposure;
};

// the glow ramp: lime, pale lime, white, gold
const RAMP = ["#a4de20", "#c9f465", "#f1f7e4", "#ffd23f"].map(hexLin);
export const ramp = (h: number): RGB => {
  const x = clamp(h, 0, 1) * 3;
  const i = Math.min(2, Math.floor(x));
  const t = x - i;
  const a = RAMP[i];
  const b = RAMP[i + 1];
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
};
const LIME = ramp(0);
const PALE = ramp(0.4);
const RED = hexLin("#ff5f45");
const GOLD = ramp(1);

type MatName = keyof typeof MAT;
export const MAT_ORDER = (Object.keys(MAT) as MatName[]).sort((a, b) => MAT[a] - MAT[b]);

interface Look {
  exposure: number;
  sun: V3;
  sunCol: RGB;
  skyAmb: RGB;
  gndAmb: RGB;
  envSky: RGB;
  envGnd: RGB;
  box1: RGB; // the key softbox overhead
  box2: RGB; // a lime gelled light behind
  strip: RGB; // a cool strip to the side
  /** Albedo (linear), metalness and roughness of every material. */
  mat: Record<MatName, [RGB, number, number]>;
  ink: RGB; // silkscreen
  cu: RGB; // the mask over copper
  poolR: number; // the board darkens away from the processor, as under a spot
  poolK: number;
  aoK: number;
  glow: number;
  thr: number;
  bloomK: number;
  ca: number; // chromatic aberration at the corners, px
  grain: number;
}

const METALS = {
  FIN: [[0.9, 0.9, 0.92], 1, 0.34],
  LID: [[0.68, 0.66, 0.62], 1, 0.26],
  TRACE: [[0.86, 0.88, 0.85], 1, 0.28],
  VIA: [[0.86, 0.88, 0.85], 1, 0.3],
  PIN: [[0.76, 0.76, 0.77], 1, 0.3],
  STEEL: [[0.86, 0.86, 0.87], 1, 0.14],
} satisfies Partial<Look["mat"]>;

const LOOK: Look = {
    exposure: 1.15,
    sun: norm([-0.7, 0.62, 0.4]),
    sunCol: [1.7, 1.6, 1.46],
    skyAmb: [0.05, 0.054, 0.064],
    gndAmb: [0.012, 0.011, 0.01],
    envSky: [0.09, 0.094, 0.105],
    envGnd: [0.006, 0.006, 0.006],
    box1: [2.6, 2.55, 2.45],
    box2: [0.72, 1.2, 0.22],
    strip: [0.95, 1.05, 1.1],
    mat: {
      ...METALS,
      BOARD: [[0.014, 0.015, 0.014], 0, 0.36],
      SUBSTRATE: [[0.03, 0.036, 0.03], 0, 0.42],
      BODY: [[0.1, 0.1, 0.11], 1, 0.4],
      BLOCK: [[0.022, 0.022, 0.024], 0, 0.52],
      DECAL: [[0.1, 0.1, 0.11], 1, 0.4],
      EMIT: [[0.5, 0.5, 0.5], 0, 0.25],
      GLASS: [[0, 0, 0], 0, 0],
      CERAMIC: [[0.3, 0.22, 0.13], 0, 0.6],
      FERRITE: [[0.055, 0.055, 0.06], 0, 0.7],
      CAP: [[0.018, 0.02, 0.03], 0, 0.35],
      PLASTIC: [[0.02, 0.02, 0.022], 0, 0.45],
      HOLE: [[0.003, 0.003, 0.003], 0, 0.9],
    },
    ink: [0.42, 0.42, 0.4],
    cu: [0.032, 0.036, 0.032],
    poolR: 30,
    poolK: 0.25,
    aoK: 0.85,
    glow: 1,
    thr: 1.4,
    bloomK: 0.35,
    ca: 0.6,
    grain: 0.018,
};
/** The mark's colours as scene light: what the lens pass turns back into #f8f9f8, #a4de20 and the jets' grey. */
const inScene = (h: string, k = 1): RGB => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => unTone(Math.min(0.965, x / 255), LOOK.exposure) * k) as RGB;
};
const HULL = inScene("#f4f5f4");
const FIN = inScene("#a4de20");
const JET = inScene("#8a8d8a");

/** The lid's laser marking, as on any processor. */
const ETCH = ["XLAUNCH", "XL-196  POST-QUANTUM LAUNCH PAD", "ML-DSA-65 \u00b7 FIPS 204", "X LAYER   2026"];

export class PqcEngine {
  readonly scene: PqcScene;
  failed = false;
  /** Set by dispose(). The canvas keeps its WebGL context after this engine is gone (React's StrictMode mounts
   *  twice on the same canvas), so a late call must not touch the context another engine now draws with. */
  private dead = false;
  onLost: (() => void) | null = null;
  /** Called when a trade's signal reaches the pad and the rocket answers. */
  onFire: ((buy: boolean) => void) | null = null;

  private gl: WebGL2RenderingContext;
  private hdr: boolean;
  private samples: number;
  private progs!: Record<"main" | "glass" | "shadow" | "sprite" | "pre" | "down" | "up" | "comp" | "rocket", Program>;
  private batches!: { boxes: Batch; cyls: Batch; glass: Batch };
  private quad!: WebGLVertexArrayObject;
  private rocketVao!: WebGLVertexArrayObject;
  private rocketCount = 0;
  /**
   * The rocket: `off` and `v` are how far along its nose it is off its hover and how fast it moves (a spring pulls it
   * back); `thrust` is how hard its engines burn (eases towards `burn`, which fades); `flash` lights it after a trade;
   * `roll` turns it round its own axis towards `rollTo`; `hov` is how lit it is by the pointer and `run` where the
   * spark on its bevel is.
   */
  private rk = { off: 0, v: 0, thrust: 0, burn: 0, flash: 0, buy: true, roll: 0, rollTo: 0, rolledAt: -99, hov: 0, run: 0 };
  /** This frame's place and turn of the rocket: columns are its right, up and front in the scene. */
  private pose = { c: [0, 0, 0] as V3, m: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
  private spriteVao!: WebGLVertexArrayObject;
  private spriteBuf!: WebGLBuffer;
  private spriteData = new Float32Array(SPRITES * 7);
  private shadowTex!: WebGLTexture;
  private shadowFb!: WebGLFramebuffer;
  private shadowVP!: M4;
  private shadowDirty = true;
  private heightTex!: WebGLTexture;
  private heightFb!: WebGLFramebuffer;
  private heightVP!: M4;
  private heightDirty = true;
  private printTex!: WebGLTexture;
  private decalTex!: WebGLTexture;
  /** The inscription on the processor's side. */
  readonly sign: SignPlate;
  private faceTex!: WebGLTexture;
  /** The side of a chip's picture, px: what setFace() takes. */
  readonly facePx: number;
  private small: boolean;
  private msFb: WebGLFramebuffer | null = null;
  private msColor: WebGLRenderbuffer | null = null;
  private msDepth: WebGLRenderbuffer | null = null;
  private sceneT: Target | null = null;
  private bloom: Target[] = [];

  private w = 1;
  private h = 1;
  private dpr = 1;
  private look: Look = LOOK;
  private fog: RGB = [0, 0, 0];

  private blocks: (BlockState & { hov: number; hit: number; hitCol: RGB })[] = [];
  /** The chips' displays: `left` is how long one still shows its trade, `on` how lit it is, `sweep` how far down it the
   *  beam that brings a picture has come, `open` whether there was a picture before, `gain` its flash. */
  private faces: { left: number; on: number; sweep: number; open: number; gain: number; col: RGB }[] = [];
  private top = -1;
  private hover = -1;
  private pulses: Pulse[] = [];
  private motes: Mote[] = [];
  private nextAmbient = 1.5;
  private t = 0;
  private t0 = -1;
  private last = 0;
  private power = 0;
  private reduced: boolean;
  private ptr = { x: 0, y: 0, nx: 0, ny: 0, in: false, sx: 0, sy: 0 };
  private cam = { pos: [0, 0, 0] as V3, vp: new Float32Array(16) as M4, view: new Float32Array(16) as M4, fov: 30 * DEG, dist: 36 };
  private screenB = new Float32Array(0);
  private pickR = new Float32Array(0);
  static readonly AZ = 38 * DEG;
  /** Camera framing on wide screens, open for tuning from the console in development. */
  tune = { dist: 11.2, sx: 0.4, sy: 0.12 };

  constructor(
    private canvas: HTMLCanvasElement,
    opts: { reduced: boolean },
  ) {
    this.reduced = opts.reduced;
    this.small = window.innerWidth < 860;
    this.facePx = this.small ? 256 : 384;
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, depth: false, stencil: false, premultipliedAlpha: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("no webgl2");
    this.gl = gl;
    this.hdr = !!(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"));
    this.samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) as number);
    canvas.addEventListener("webglcontextlost", this.lost);
    this.scene = buildPqc(this.small);
    this.blocks = this.scene.blocks.map(() => ({ kind: 0, rank: 99, hov: 0, hit: 0, hitCol: LIME }));
    this.faces = this.scene.blocks.map(() => ({ left: 0, on: 0, sweep: 9, open: 0, gain: 0, col: LIME }));
    this.screenB = new Float32Array(this.blocks.length * 3);
    this.pickR = new Float32Array(this.blocks.length);
    if (this.reduced) this.power = 1;
    this.init();
    const side = this.scene.boxes.find((b) => b.mat === MAT.DECAL)!;
    this.sign = new SignPlate(gl, { c: side.c, x: side.x, y: side.y, n: [1, 0, 0] }, this.small, this.reduced);
  }

  private lost = (e: Event) => {
    e.preventDefault();
    this.failed = true;
    this.onLost?.();
  };

  dispose() {
    if (this.dead) return;
    this.dead = true;
    this.canvas.removeEventListener("webglcontextlost", this.lost);
    const gl = this.gl;
    this.freeTargets();
    for (const p of Object.values(this.progs ?? {})) gl.deleteProgram(p.p);
    gl.deleteTexture(this.shadowTex);
    gl.deleteFramebuffer(this.shadowFb);
    gl.deleteTexture(this.heightTex);
    gl.deleteFramebuffer(this.heightFb);
    gl.deleteTexture(this.printTex);
    gl.deleteTexture(this.decalTex);
    gl.deleteTexture(this.faceTex);
    this.sign.dispose();
  }

  // ------------------------------------------------------------------------------------------ setup

  private init() {
    const gl = this.gl;
    this.progs = {
      main: program(gl, MAIN_VS, MAIN_FS),
      glass: program(gl, MAIN_VS, GLASS_FS),
      shadow: program(gl, SHADOW_VS, SHADOW_FS),
      sprite: program(gl, SPRITE_VS, SPRITE_FS),
      pre: program(gl, QUAD_VS, PRE_FS),
      down: program(gl, QUAD_VS, DOWN_FS),
      up: program(gl, QUAD_VS, UP_FS),
      comp: program(gl, QUAD_VS, COMP_FS),
      rocket: program(gl, ROCKET_VS, ROCKET_FS),
    };
    const S = this.scene;
    const box = boxMesh();
    this.batches = {
      boxes: this.batch(box, S.boxes),
      cyls: this.batch(cylinderMesh(48), S.cyls),
      glass: this.batch(box, S.glass),
    };

    // the rocket: positions, normals and (kind, place round the edge, part), at locations 0..2
    const rm = buildRocket();
    this.rocketVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.rocketVao);
    [rm.pos, rm.nrm, rm.aux].forEach((data, i) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 0, 0);
    });
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, rm.idx, gl.STATIC_DRAW);
    this.rocketCount = rm.idx.length;
    gl.bindVertexArray(null);

    this.quad = gl.createVertexArray()!;
    gl.bindVertexArray(this.quad);
    const qb = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, qb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.spriteVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.spriteVao);
    this.spriteBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.spriteData.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
    gl.bindVertexArray(null);

    const depthMap = (size: number, compare: boolean): [WebGLTexture, WebGLFramebuffer] => {
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, size, size, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      // a depth texture is only filterable when it is compared
      const f = compare ? gl.LINEAR : gl.NEAREST;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (compare) {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
      }
      const fb = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
      gl.drawBuffers([gl.NONE]);
      gl.readBuffer(gl.NONE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return [tex, fb];
    };
    [this.shadowTex, this.shadowFb] = depthMap(SHADOW_SZ, true);
    // the board seen from straight above, for ambient occlusion
    [this.heightTex, this.heightFb] = depthMap(this.small ? 1024 : 2048, false);
    this.heightVP = mul(ortho(-HEIGHT_EXT, HEIGHT_EXT, -HEIGHT_EXT, HEIGHT_EXT, 1, 40), lookAt([0, 30, 0], [0, 0, 0], [0, 0, -1]));

    // copper, pads and silkscreen
    const ps = this.small ? 1024 : 2048;
    this.printTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.printTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, paintPrint(S.print, S.printR, ps));
    this.mipmapped();
    this.decalTex = texture(gl, 4, 4, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    // one picture for each token chip
    this.faceTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.faceTex);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.floor(Math.log2(this.facePx)) + 1, gl.RGBA8, this.facePx, this.facePx, CHIPS);
    this.mipmapped(gl.TEXTURE_2D_ARRAY);
    this.setShadowLight(this.look.sun);
  }

  /** Mipmaps and anisotropic filtering for the texture bound now. */
  private mipmapped(kind: number = this.gl.TEXTURE_2D) {
    const gl = this.gl;
    gl.generateMipmap(kind);
    gl.texParameteri(kind, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(kind, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(kind, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(kind, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
    if (aniso) gl.texParameterf(kind, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  }

  private setShadowLight(sun: V3) {
    const ext = 34;
    this.shadowVP = mul(ortho(-ext, ext, -ext, ext, 1, 160), lookAt([sun[0] * 80, sun[1] * 80, sun[2] * 80], [0, 3, 0]));
    this.shadowDirty = true;
  }

  private batch(mesh: Mesh, inst: Inst[]): Batch {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const vb = (data: Float32Array, loc: number, size: number) => {
      const b = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    };
    vb(mesh.pos, 0, 3);
    vb(mesh.nrm, 1, 3);
    const eb = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, eb);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.idx, gl.STATIC_DRAW);
    const data = new Float32Array(Math.max(1, inst.length) * 14);
    inst.forEach((it, i) => data.set(this.pack(it), i * 14));
    const ibuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, ibuf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    for (let k = 0; k < 4; k++) {
      gl.enableVertexAttribArray(2 + k);
      gl.vertexAttribPointer(2 + k, 3, gl.FLOAT, false, 56, k * 12);
      gl.vertexAttribDivisor(2 + k, 1);
    }
    gl.enableVertexAttribArray(6);
    gl.vertexAttribPointer(6, 2, gl.FLOAT, false, 56, 48);
    gl.vertexAttribDivisor(6, 1);
    const emit = new Float32Array(Math.max(1, inst.length) * 4);
    const ebuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, ebuf);
    gl.bufferData(gl.ARRAY_BUFFER, emit, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(7);
    gl.vertexAttribPointer(7, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(7, 1);
    gl.bindVertexArray(null);
    return { vao, n: mesh.idx.length, count: inst.length, ibuf, ebuf, emit };
  }

  private pack(it: Inst): Float32Array {
    const d = new Float32Array(14);
    d.set(it.c, 0);
    d.set(it.x, 3);
    d.set(it.y, 6);
    d.set(it.z, 9);
    d[12] = it.mat;
    d[13] = it.seed;
    return d;
  }

  private freeTargets() {
    const gl = this.gl;
    if (this.msFb) gl.deleteFramebuffer(this.msFb);
    if (this.msColor) gl.deleteRenderbuffer(this.msColor);
    if (this.msDepth) gl.deleteRenderbuffer(this.msDepth);
    this.msFb = this.msColor = this.msDepth = null;
    freeTarget(gl, this.sceneT);
    this.sceneT = null;
    this.bloom.forEach((t) => freeTarget(gl, t));
    this.bloom = [];
  }

  private makeTargets(): void {
    const gl = this.gl;
    this.freeTargets();
    const W = this.canvas.width;
    const H = this.canvas.height;
    const fmt = this.hdr ? gl.RGBA16F : gl.RGBA8;
    this.msFb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.msFb);
    this.msColor = gl.createRenderbuffer()!;
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.msColor);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, fmt, W, H);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, this.msColor);
    this.msDepth = gl.createRenderbuffer()!;
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.msDepth);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, gl.DEPTH_COMPONENT24, W, H);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.msDepth);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      if (this.hdr) {
        this.hdr = false;
        return this.makeTargets();
      }
      if (this.samples > 0) {
        this.samples = 0;
        return this.makeTargets();
      }
      throw new Error("framebuffer");
    }
    this.sceneT = colorTarget(gl, W, H, this.hdr);
    let w = Math.max(1, W >> 1);
    let h = Math.max(1, H >> 1);
    for (let i = 0; i < 6; i++) {
      this.bloom.push(colorTarget(gl, w, h, this.hdr));
      w = Math.max(1, w >> 1);
      h = Math.max(1, h >> 1);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  // ------------------------------------------------------------------------------------------ inputs

  resize(w: number, h: number, dpr: number) {
    if (this.dead) return;
    const W = Math.max(1, Math.round(w * dpr));
    const H = Math.max(1, Math.round(h * dpr));
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    if (this.canvas.width === W && this.canvas.height === H && this.sceneT) return;
    this.canvas.width = W;
    this.canvas.height = H;
    this.makeTargets();
  }

  /** The page's colour behind the canvas (sRGB 0..1), which the board fades into. */
  setBackground(bg: RGB) {
    const e = this.look.exposure;
    this.fog = [unTone(bg[0], e), unTone(bg[1], e), unTone(bg[2], e)];
  }

  /**
   * Draws the engraving on the side of the processor (the top strip of the image) and the laser marking on its
   * lid (the square below it).
   */
  setDecal(font: string) {
    if (this.dead) return;
    const gl = this.gl;
    const D = this.small ? 768 : 1536;
    const cv = document.createElement("canvas");
    cv.width = cv.height = D;
    const x = cv.getContext("2d")!;
    x.fillStyle = "#fff";
    x.textBaseline = "alphabetic";
    // lid x across and lid z down; the marking sits in the half nearest the camera
    const lh = this.scene.lidHalf;
    const at = (u: number, v: number): [number, number] => [((u / lh) * 0.5 + 0.5) * D, ((v / lh) * 0.5 + 0.5) * D];
    const u = D / (2 * lh); // px per world unit
    x.font = `700 ${0.46 * u}px ${font}`;
    x.fillText(ETCH[0], ...at(-3.3, 1.55));
    x.font = `600 ${0.22 * u}px ui-sans-serif, "Helvetica Neue", Arial, sans-serif`;
    x.fillText(ETCH[1], ...at(-3.3, 2.12));
    x.fillText(ETCH[2], ...at(-3.3, 2.5));
    x.font = `500 ${0.2 * u}px ui-monospace, Menlo, monospace`;
    x.fillText(ETCH[3], ...at(-3.3, 3.05));
    // a data matrix code, and the pin-1 mark in the corner
    let r = 0x51f3a9;
    const [mx, my] = at(1.75, 1.05);
    const cell = 0.11 * u;
    for (let i = 0; i < 12; i++)
      for (let j = 0; j < 12; j++) {
        r = (r * 1103515245 + 12345) & 0x7fffffff;
        if (i === 0 || j === 11 || (i === 11 && j % 2 === 0) || (j === 0 && i % 2 === 1) || (r >> 16) % 2) x.fillRect(mx + j * cell, my + i * cell, cell, cell);
      }
    const [tx, ty] = at(-3.55, 3.55);
    x.beginPath();
    x.moveTo(tx, ty);
    x.lineTo(tx + 0.45 * u, ty);
    x.lineTo(tx, ty - 0.45 * u);
    x.fill();
    // the unit the main pass reads the decal from; the comp pass leaves the bloom bound on it
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.decalTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, cv);
    this.mipmapped();
  }

  /** Lights a chip's top with a picture (facePx square) for a few seconds. `again` only swaps the picture of a chip
   *  that is showing one, as when its logo has arrived. */
  setFace(i: number, cv: HTMLCanvasElement, buy: boolean, again = false) {
    const f = this.faces[i];
    if (this.dead || !f || i >= CHIPS) return;
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.faceTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, this.facePx, this.facePx, 1, gl.RGBA, gl.UNSIGNED_BYTE, cv);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    if (again) return;
    f.open = this.reduced || f.on > 0.3 ? 1 : 0;
    f.sweep = this.reduced ? 9 : -0.05;
    f.left = SHOWN;
    f.gain = this.reduced ? 0 : 0.6;
    f.col = buy ? LIME : RED;
  }

  /** Lets a chip's picture go out, as when the chip now stands for another token. */
  clearFace(i: number) {
    if (this.faces[i]) this.faces[i].left = 0;
  }

  setBlocks(states: BlockState[], top: number) {
    states.forEach((s, i) => {
      const b = this.blocks[i];
      if (!b) return;
      b.kind = s.kind;
      b.rank = s.rank;
    });
    this.top = top;
  }

  /** What the processor's side says, in turns. */
  setSigns(list: Sign[], font: string) {
    if (!this.dead) this.sign.set(list, font);
  }

  setPointer(x: number, y: number, inside: boolean) {
    this.ptr.x = x;
    this.ptr.y = y;
    this.ptr.in = inside;
    this.ptr.nx = clamp((x / this.w) * 2 - 1, -1, 1);
    this.ptr.ny = clamp((y / this.h) * 2 - 1, -1, 1);
  }

  setHover(i: number) {
    this.hover = i;
  }

  /**
   * A trade: the signal runs from the token's component (or from the end of some trace for a token that is not on the
   * board) into the processor, and the rocket answers when it gets there.
   */
  trade(block: number, buy: boolean, strength = 1, salt = 0) {
    const T = this.scene.traces;
    let ti = block >= 0 ? (this.scene.blocks[block]?.trace ?? -1) : -1;
    if (ti < 0) {
      const free = T.map((t, i) => (t.block < 0 ? i : -1)).filter((i) => i >= 0);
      ti = free[salt % free.length];
    }
    const col = buy ? LIME : RED;
    this.pulses.push({ trace: ti, p: T[ti].len + 0.5, dir: -1, speed: 9 + strength * 3, col, k: clamp(0.7 + strength * 0.5, 0.7, 1.6), fire: buy ? 1 : 2 });
    if (block >= 0 && this.blocks[block]) {
      this.blocks[block].hit = 1;
      this.blocks[block].hitCol = col;
    }
    if (this.pulses.length > 24) this.pulses.shift();
  }

  /** The rocket answers a trade: a buy lights the engines and it climbs, a sell flashes it red and it sinks. */
  private fire(buy: boolean, k: number) {
    const r = this.rk;
    r.buy = buy;
    r.flash = 1;
    if (this.reduced) return void this.onFire?.(buy);
    if (buy) {
      r.burn = Math.min(1.5, r.burn + 0.75 * k);
      r.v = Math.min(3.4, r.v + 2.1 * k);
      // now and then it rolls right round its own axis, at most every several seconds so a busy minute doesn't spin it
      if (this.t - r.rolledAt > 9 && r.rollTo - r.roll < 0.05) {
        r.rollTo += Math.PI * 2;
        r.rolledAt = this.t;
      }
    } else {
      r.burn *= 0.35;
      r.v = Math.max(-2.2, r.v - 1.3 * k);
    }
    // sparks off the jets
    const col = buy ? LIME : RED;
    const back = this.toScene([-NOSE[0], -NOSE[1], 0]);
    for (let i = 0; i < 18; i++) {
      const j = JETS[i % 3];
      const p = this.atRocket([j.end[0], j.end[1], -0.04]);
      const sp = 1.6 + Math.random() * 3;
      const sway = () => (Math.random() - 0.5) * 1.5;
      this.motes.push({
        p,
        v: [back[0] * sp + sway(), back[1] * sp + sway(), back[2] * sp + sway()],
        life: 0,
        max: 0.5 + Math.random() * 0.8,
        col,
        size: 0.05 + Math.random() * 0.07,
      });
    }
    if (this.motes.length > 400) this.motes.splice(0, this.motes.length - 400);
    this.onFire?.(buy);
  }

  /** A direction on the rocket (mesh axes), as a direction in the scene. */
  private toScene(d: V3): V3 {
    const m = this.pose.m;
    return [m[0] * d[0] + m[3] * d[1] + m[6] * d[2], m[1] * d[0] + m[4] * d[1] + m[7] * d[2], m[2] * d[0] + m[5] * d[1] + m[8] * d[2]];
  }
  /** A point on the rocket (mesh units), in the scene. */
  private atRocket(p: V3): V3 {
    const d = this.toScene(p);
    const c = this.pose.c;
    return [c[0] + d[0] * SIZE, c[1] + d[1] * SIZE, c[2] + d[2] * SIZE];
  }

  /** The corners of a component's top on the screen (CSS px), going round; none when it is behind the camera. */
  topOf(i: number): [number, number][] {
    const b = this.scene.blocks[i];
    if (!b) return [];
    const h = this.scene.boxes[b.body].x[0];
    const at = [[-h, -h], [h, -h], [h, h], [-h, h]].map(([x, z]) => this.pointAt(add(b.c, [x, 0, z])));
    return at.every((p) => p) ? (at as [number, number][]) : [];
  }

  /** Screen position (CSS px) of a component's top, as of the last frame. */
  blockAt(i: number): [number, number] | null {
    if (i < 0 || i * 3 >= this.screenB.length || this.screenB[i * 3 + 2] <= 0) return null;
    return [this.screenB[i * 3], this.screenB[i * 3 + 1]];
  }

  /**
   * Components in the order tokens should take them: the ones in plain view first (on wide screens the left half
   * sits under the headline and the bottom right under the live trades), nearest the processor first.
   */
  rankBlocks(): number[] {
    const t = this.t;
    this.updateCamera(1e6, false);
    const mobile = this.w < 860;
    const [x0, x1, y0, y1] = mobile ? [0.05, 0.95, 0.06, 0.94] : [0.54, 0.97, 0.08, 0.7];
    const c = this.screenOf([0, 2.5, 0]);
    const r = this.scene.blocks.map((b, i) => {
      const s = this.screenOf(b.c);
      const u = s[0] / this.w;
      const v = s[1] / this.h;
      const seen = s[2] > 0 && u > x0 && u < x1 && v > y0 && v < y1;
      return { i, k: (seen ? 0 : 1e6) + Math.hypot(s[0] - c[0], s[1] - c[1]) };
    });
    this.updateCamera(t, false);
    return r.sort((a, b) => a.k - b.k).map((o) => o.i);
  }

  /** Screen position (CSS px) of a point in the scene. */
  pointAt(p: V3): [number, number] | null {
    const s = this.screenOf(p);
    return s[2] > 0 ? [s[0], s[1]] : null;
  }

  /** The token component under a point (CSS px), or -1. */
  pick(x: number, y: number): number {
    let best = -1;
    let bd = Infinity;
    for (let i = 0; i < this.blocks.length; i++) {
      if (this.screenB[i * 3 + 2] <= 0) continue;
      const dx = this.screenB[i * 3] - x;
      const dy = this.screenB[i * 3 + 1] - y;
      const d = Math.hypot(dx, dy);
      if (d < this.pickR[i] && d < bd) {
        bd = d;
        best = i;
      }
    }
    return best;
  }

  // ------------------------------------------------------------------------------------------ frame

  private updateCamera(t: number, follow = true) {
    const mobile = this.w < 860;
    const asp = this.w / this.h;
    const P = this.ptr;
    if (follow) {
      const k = this.reduced ? 1 : 0.05;
      P.sx += ((P.in ? P.nx : 0) - P.sx) * k;
      P.sy += ((P.in ? P.ny : 0) - P.sy) * k;
    }
    const intro = this.reduced ? 1 : eio(clamp((t - 0.1) / 2.8, 0, 1));
    let fov: number, dist: number, el: number, sx: number, sy: number;
    let az = PqcEngine.AZ;
    let target: V3;
    if (mobile) {
      fov = 34 * DEG;
      el = 28 * DEG;
      target = [0, 4.4, 0];
      dist = clamp(Math.max(9.5 / (Math.tan(fov / 2) * asp), 8.2 / Math.tan(fov / 2)), 22, 70);
      sx = 0;
      sy = -0.05; // the bar over the page needs its room
    } else {
      fov = 30 * DEG;
      el = 30 * DEG;
      target = [0, 4.4, 0];
      dist = clamp(this.tune.dist / Math.tan(fov / 2), 24, 70) * clamp(1.7 / asp, 0.92, 1.3);
      sx = clamp(this.tune.sx * (asp / 1.7), 0.26, 0.5);
      sy = this.tune.sy;
    }
    el = lerp(58 * DEG, el, intro) - P.sy * 3 * DEG;
    az = lerp(az + 28 * DEG, az, intro) + P.sx * 5 * DEG;
    dist = lerp(dist * 1.45, dist, intro);
    const pos: V3 = [target[0] + dist * Math.sin(az) * Math.cos(el), target[1] + dist * Math.sin(el), target[2] + dist * Math.cos(az) * Math.cos(el)];
    const view = lookAt(pos, target);
    const vp = mul(perspective(fov, asp, 1, 300, sx, sy), view);
    this.cam = { pos, vp, view, fov, dist };
  }

  private screenOf(p: V3): [number, number, number] {
    const n = project(this.cam.vp, p);
    return [(n[0] * 0.5 + 0.5) * this.w, (0.5 - n[1] * 0.5) * this.h, n[3]];
  }

  private simulate(dt: number) {
    const t = this.t;
    if (!this.reduced) this.power = clamp((t - 0.9) / 1.4, 0, 1);
    const T = this.scene.traces;
    // signals
    for (const p of this.pulses) p.p += p.speed * dt * p.dir;
    const keep: Pulse[] = [];
    for (const p of this.pulses) {
      if (p.dir < 0 && p.p <= 0) {
        if (p.fire) this.fire(p.fire === 1, p.k);
        p.fire = 0;
      }
      const tail = 6;
      if ((p.dir < 0 && p.p < -tail) || (p.dir > 0 && p.p > T[p.trace].len + tail)) continue;
      keep.push(p);
    }
    this.pulses = keep;
    // the processor talks to the board on its own, now and then
    if (!this.reduced && t > this.nextAmbient) {
      this.nextAmbient = t + 0.35 + Math.random() * 0.9;
      const ti = Math.floor(Math.random() * T.length);
      this.pulses.push({ trace: ti, p: -0.5, dir: 1, speed: 7 + Math.random() * 5, col: ramp(T[ti].hue * 0.7), k: 0.3 + Math.random() * 0.35, fire: 0 });
    }
    // the inscription: when it changes, signals run in along a dozen traces and arrive together
    if (this.sign.tick(t, dt))
      for (let k = 0; k < 12; k++) {
        const ti = (Math.floor(Math.random() * 3) + k * Math.floor(T.length / 12)) % T.length;
        this.pulses.push({ trace: ti, p: T[ti].len + 0.5, dir: -1, speed: (T[ti].len + 0.5) / 0.7, col: PALE, k: 0.85, fire: 0 });
      }
    // components
    this.blocks.forEach((b, i) => {
      b.hov += ((i === this.hover ? 1 : 0) - b.hov) * Math.min(1, dt * 10);
      b.hit *= Math.exp(-dt / 0.9);
    });
    for (const f of this.faces) {
      f.left = Math.max(0, f.left - dt);
      f.on += ((f.left > 0 ? 1 : 0) - f.on) * (1 - Math.exp(-dt * (f.left > 0 ? 18 : 4.5)));
      f.sweep += dt / 0.6;
      if (f.sweep > 1.3) f.open = 1;
      f.gain *= Math.exp(-dt / 0.45);
    }
    // the rocket: a spring holds it at its hover, its engines burn down, it finishes its roll
    const r = this.rk;
    r.v += (-r.off * 13 - r.v * 2.9) * dt;
    r.off += r.v * dt;
    r.burn *= Math.exp(-dt / 0.95);
    r.thrust += (r.burn - r.thrust) * (1 - Math.exp(-dt * 7));
    r.flash *= Math.exp(-dt / 0.6);
    r.roll += (r.rollTo - r.roll) * (1 - Math.exp(-dt * 2.3));
    // sparks
    for (const m of this.motes) {
      m.life += dt;
      const drag = Math.exp(-dt * 1.8);
      m.v = [m.v[0] * drag, m.v[1] * drag, m.v[2] * drag];
      m.p = [m.p[0] + m.v[0] * dt, m.p[1] + m.v[1] * dt, m.p[2] + m.v[2] * dt];
    }
    this.motes = this.motes.filter((m) => m.life < m.max);
  }

  private headOf(p: Pulse): V3 | null {
    const segs = this.scene.traces[p.trace].segs;
    const s = clamp(p.p, 0, this.scene.traces[p.trace].len);
    for (const g of segs) {
      if (s <= g.s1 + 1e-6) {
        const u = g.s1 > g.s0 ? (s - g.s0) / (g.s1 - g.s0) : 0;
        return lerp3(g.a, g.b, clamp(u, 0, 1));
      }
    }
    return null;
  }

  /** Writes every instance's glow for this frame and picks the point lights. */
  private emissive(): { pl: Float32Array; plc: Float32Array; n: number } {
    const B = this.batches;
    for (const b of Object.values(B)) b.emit.fill(0);
    const arr = (k: Kind) => (k === 0 ? B.boxes.emit : B.cyls.emit);
    const add3 = (a: Float32Array, idx: number, c: RGB, k: number) => {
      a[idx * 4] += c[0] * k;
      a[idx * 4 + 1] += c[1] * k;
      a[idx * 4 + 2] += c[2] * k;
    };
    const S = this.scene;
    const side = S.boxes.find((b) => b.mat === MAT.DECAL)!;
    const g = this.look.glow;
    const pw = this.power;
    const t = this.t;
    const rk = this.rk;
    // the LEDs that are always on: the strip in the case's frame, the power stages' status lights; and the pad's own
    // lights, which run round it, faster and brighter while the engines burn
    const breathe = 0.93 + 0.07 * Math.sin(t * 1.3) + this.sign.surge * 0.9;
    const spin = this.reduced ? 0 : t * 1.5 + rk.run * 2;
    const fire = rk.buy ? LIME : RED;
    for (const e of S.glow) {
      if (e.ph == null) add3(arr(e.kind), e.idx, ramp(e.hue), e.k * g * pw * breathe);
      else {
        const wave = Math.pow(0.5 + 0.5 * Math.cos(e.ph * 2 - spin), 3);
        add3(arr(e.kind), e.idx, ramp(e.hue), e.k * g * pw * (0.22 + 0.95 * wave + rk.thrust * 0.9));
        add3(arr(e.kind), e.idx, fire, rk.flash * 3 * g);
      }
    }
    // signals: the trace they run on glows faintly (the comet itself is drawn as sprites); no point lights, whose
    // glint on the glossy board would run beside the trace
    const lights: { p: V3; c: RGB; k: number; r: number }[] = [];
    for (const p of this.pulses) {
      const tr = S.traces[p.trace];
      for (const sg of tr.segs) {
        let k = 0;
        if (p.p >= sg.s0 && p.p <= sg.s1) k = 1;
        else if (p.dir > 0 && p.p > sg.s1) k = Math.exp(-(p.p - sg.s1) / 0.9);
        else if (p.dir < 0 && p.p < sg.s0) k = Math.exp(-(sg.s0 - p.p) / 0.9);
        if (k > 0.01) add3(B.boxes.emit, sg.idx, p.col, k * p.k * 0.45 * g);
      }
    }
    // the token chips: their LEDs burn by rank (gold for a graduated token), flash when traded, and brighten under the
    // pointer, with a faint lift on the chip itself
    S.blocks.forEach((bl, i) => {
      const b = this.blocks[i];
      const base = b.kind === 0 ? 0 : b.kind === 2 ? 1.0 : b.rank === 0 ? 2.2 : b.rank < 5 ? 1.3 : 0.8;
      const col = b.kind === 2 ? GOLD : i === this.top ? PALE : LIME;
      add3(B.boxes.emit, bl.led, col, base * g * pw * (0.88 + 0.12 * Math.sin(t * 1.7 + i)));
      add3(B.boxes.emit, bl.led, b.hitCol, b.hit * 7 * g);
      add3(B.boxes.emit, bl.led, [0.92, 1, 0.8], b.hov * 2.5);
      add3(B.boxes.emit, bl.body, [0.7, 1, 0.4], b.hov * 0.03);
      const f = this.faces[i];
      if (f.on > 0.004) {
        B.boxes.emit[bl.body * 4 + 3] = i + 1; // which picture this chip shows
        lights.push({ p: [bl.c[0], bl.c[1] + 1.1, bl.c[2]], c: f.col, k: f.on * (1.1 + f.gain * 2), r: 2.1 });
      }
      const lp = S.boxes[bl.led].c;
      if (b.hit > 0.1 || i === this.top || b.hov > 0.1)
        lights.push({ p: [lp[0], 0.45, lp[2]], c: b.hit > 0.1 ? b.hitCol : col, k: 0.5 + b.hit * 2 + b.hov * 0.6, r: 1.4 });
    });
    // the change of the inscription lights the processor's side
    const sl = this.sign.light();
    if (sl.plate > 0.01) lights.push({ p: [side.c[0] + 0.9, side.c[1] + 0.2, side.c[2]], c: PALE, k: 2.4 * sl.plate, r: 1.6 });
    if (sl.lattice > 0.01) lights.push({ p: LATTICE.c, c: PALE, k: 2.6 * sl.lattice, r: 2.2 });
    lights.sort((a, b) => b.k - a.k);

    // eight point lights: the pad's own light, the engines' fire on it, a trade's flash, the pointer on the rocket,
    // then the brightest chips
    const pl = new Float32Array(32);
    const plc = new Float32Array(24);
    let n = 0;
    const put = (p: V3, r: number, c: RGB, k: number) => {
      if (n >= 8 || k <= 0.01) return;
      pl.set([p[0], p[1], p[2], r], n * 4);
      plc.set([c[0] * k, c[1] * k, c[2] * k], n * 3);
      n++;
    };
    put([0, S.shellBox.base + 0.45, 0], 3.2, ramp(0.1), 1.35 * pw * breathe);
    const foot = this.atRocket([JETS[1].end[0] * 1.15, JETS[1].end[1] * 1.15, 0]);
    put([foot[0], Math.max(S.shellBox.base + 0.5, foot[1] - 0.6), foot[2]], 1.9, PALE, (0.35 + rk.thrust * 4.2) * pw);
    put(S.rocket.c, 3.0, fire, rk.flash * 4.2);
    put([0, S.shellBox.base + 0.4, 0], 1.8, ramp(0.2), rk.hov * 1.5);
    for (const l of lights) put(l.p, l.r, l.c, l.k);
    return { pl, plc, n };
  }

  private sprites(): number {
    const D = this.spriteData;
    let n = 0;
    const put = (p: V3, c: RGB, k: number, size: number) => {
      if (n >= SPRITES) return;
      D.set([p[0], p[1], p[2], c[0] * k, c[1] * k, c[2] * k, size], n * 7);
      n++;
    };
    const g = this.look.glow;
    for (const m of this.motes) {
      const u = m.life / m.max;
      put(m.p, m.col, 3.5 * (1 - u) * Math.min(1, u * 8) * g, m.size);
    }
    // the flames: a soft column of points out of each jet, flickering, longer and hotter under thrust
    const rk = this.rk;
    const pw = this.power;
    if (pw > 0.02) {
      const back = this.toScene([-NOSE[0], -NOSE[1], 0]);
      const side = this.toScene([-NOSE[1], NOSE[0], 0]);
      const push = rk.thrust;
      const N = 15;
      JETS.forEach((j, i) => {
        const p0 = this.atRocket([j.end[0], j.end[1], -0.04]);
        const flick = 1 + 0.12 * Math.sin(this.t * 23 + i * 2.1) + 0.08 * Math.sin(this.t * 41 + i * 4.7);
        const L = (0.55 + push * 1.55) * flick * (i === 1 ? 1.12 : 1);
        for (let k = 0; k < N; k++) {
          const u = (k + ((this.t * 5 + i * 0.37) % 1)) / N;
          const sway = 0.05 * u * Math.sin(this.t * 9 + k * 1.3 + i * 2);
          const p: V3 = [p0[0] + back[0] * L * u + side[0] * sway, p0[1] + back[1] * L * u + side[1] * sway, p0[2] + back[2] * L * u + side[2] * sway];
          const hot = Math.exp(-u * 4.5);
          const c: RGB = [lerp(LIME[0], 0.95, hot), lerp(LIME[1], 1, hot), lerp(LIME[2], 0.8, hot)];
          const fade = Math.pow(1 - u, 1.7) * Math.min(1, u * 12 + 0.35);
          put(p, c, fade * (0.55 + push * 1.5) * pw * g, j.w * SIZE * (0.75 + 0.35 * Math.sin(Math.PI * Math.min(1, u * 1.2))) * (1 - 0.5 * u));
        }
      });
    }
    // each signal is a comet on its trace: a hot head and a fading tail that follows the trace round its corners,
    // just over the copper so it stays on the line from any angle
    const TAIL = 9;
    for (const p of this.pulses) {
      const len = this.scene.traces[p.trace].len;
      for (let k = 0; k <= TAIL; k++) {
        const at = p.p - k * 0.065 * p.dir;
        if (at < 0 || at > len) continue;
        const h = this.headOf({ ...p, p: at });
        if (!h) continue;
        const f = 1 - k / (TAIL + 1);
        if (k === 0) {
          put([h[0], 0.034, h[2]], [0.5 + p.col[0] * 0.5, 0.5 + p.col[1] * 0.5, 0.5 + p.col[2] * 0.5], 4.5 * p.k * g, 0.13);
          put([h[0], 0.034, h[2]], p.col, 2.2 * p.k * g, 0.34);
        } else put([h[0], 0.034, h[2]], p.col, 2.6 * f * f * p.k * g, 0.05 + 0.1 * f);
      }
    }
    return n;
  }

  /** Where the rocket is this frame: it faces the viewer a little to one side, sways, floats and rolls. */
  private poseRocket(dt: number) {
    const c = this.scene.rocket.c;
    const rk = this.rk;
    const a = this.screenOf(c);
    const top = this.screenOf([c[0], c[1] + SIZE, c[2]]);
    const r = Math.hypot(top[0] - a[0], top[1] - a[1]);
    const over = this.ptr.in && a[2] > 0 && Math.hypot(this.ptr.x - a[0], this.ptr.y - a[1]) < r * 0.95;
    rk.hov += ((over ? 1 : 0) - rk.hov) * (1 - Math.exp(-dt * (over ? 6 : 3.5)));
    if (!this.reduced) rk.run += dt * (0.5 * rk.hov + 0.8 * rk.thrust);

    const t = this.reduced ? 0 : this.t;
    const yaw = Math.atan2(this.cam.pos[0] - c[0], this.cam.pos[2] - c[2]) - 0.2 + 0.3 * Math.sin(t * 0.35);
    const pitch = -0.2 + 0.05 * Math.sin(t * 0.53 + 1);
    const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
    // turn about y, then tip about x (column-major)
    const A = [cy, 0, -sy, sp * sy, cp, sp * cy, cp * sy, -sp, cp * cy];
    // and first of all the roll about its own nose
    const [co, si] = [Math.cos(rk.roll), Math.sin(rk.roll)];
    const [nx, ny] = NOSE;
    const B = [co + nx * nx * (1 - co), nx * ny * (1 - co), -ny * si, nx * ny * (1 - co), co + ny * ny * (1 - co), nx * si, ny * si, -nx * si, co];
    const m = Array<number>(9);
    for (let k = 0; k < 3; k++) for (let i = 0; i < 3; i++) m[k * 3 + i] = A[i] * B[k * 3] + A[3 + i] * B[k * 3 + 1] + A[6 + i] * B[k * 3 + 2];
    this.pose.m = m;
    const nose = this.toScene([nx, ny, 0]);
    const off = clamp(rk.off, -0.55, 0.85) + 0.06 * Math.sin(t * 0.9);
    this.pose.c = [c[0] + nose[0] * off, c[1] + nose[1] * off, c[2] + nose[2] * off];
  }

  /** The rocket in the glass case, in the mark's own colours under the scene's fog and lens. */
  private drawRocket() {
    const gl = this.gl;
    const P = this.progs.rocket;
    const u = P.u;
    const rk = this.rk;
    const t = this.reduced ? 0 : this.t;
    const { c, m } = this.pose;
    const k = SIZE * (0.94 + 0.06 * this.power);
    const model = new Float32Array([m[0] * k, m[1] * k, m[2] * k, 0, m[3] * k, m[4] * k, m[5] * k, 0, m[6] * k, m[7] * k, m[8] * k, 0, c[0], c[1], c[2], 1]);
    // its lights stand with the viewer: a key over the left shoulder and a fill low on the left
    const w = this.cam.view;
    const from = (x: number, y: number, z: number): V3 => norm([w[0] * x + w[1] * y + w[2] * z, w[4] * x + w[5] * y + w[6] * z, w[8] * x + w[9] * y + w[10] * z]);
    gl.useProgram(P.p);
    gl.uniformMatrix4fv(u.uVP, false, this.cam.vp);
    gl.uniformMatrix4fv(u.uModel, false, model);
    gl.uniformMatrix3fv(u.uRot, false, m);
    gl.uniform3fv(u.uCam, this.cam.pos);
    gl.uniform3fv(u.uFog, this.fog);
    gl.uniform1f(u.uFogNear, this.cam.dist + 4);
    gl.uniform1f(u.uFogFar, this.cam.dist + 70);
    gl.uniform3fv(u.uKey, from(-0.45, 0.6, 1));
    gl.uniform3fv(u.uFill, from(-0.8, -0.35, 0.55));
    gl.uniform3fv(u.uHull, HULL);
    gl.uniform3fv(u.uFin, FIN);
    gl.uniform3fv(u.uJet, JET);
    this.studio(P);
    // a sheen crosses the faces every nine seconds, and a spark runs round the bevels
    const ph = (t % 9) / 1.9;
    gl.uniform1f(u.uSheen, ph < 1 ? -1.6 + ph * 3.2 : 9);
    gl.uniform1f(u.uRun, (t * 0.07 + rk.run * 0.35) % 1);
    gl.uniform1f(u.uSpark, (0.55 + 1.2 * rk.hov + 0.6 * rk.thrust) * this.power);
    gl.uniform1f(u.uGain, (0.25 + 0.75 * this.power) * (1 + 0.12 * rk.hov));
    gl.uniform1f(u.uPad, (0.3 + 0.9 * rk.thrust) * this.power);
    const heat = (0.5 + 2.6 * rk.thrust) * this.power;
    gl.uniform3fv(u.uHeat, [(LIME[0] * 0.8 + 0.2) * heat, (LIME[1] * 0.8 + 0.2) * heat, (LIME[2] * 0.8 + 0.1) * heat]);
    const col = rk.buy ? LIME : RED;
    const fk = rk.flash * (rk.buy ? 1.3 : 1.9);
    gl.uniform3fv(u.uFlash, [col[0] * fk, col[1] * fk, col[2] * fk]);
    const h = rk.hov * 1.7;
    gl.uniform3fv(u.uRim, [LIME[0] * h, LIME[1] * h, LIME[2] * h]);
    gl.bindVertexArray(this.rocketVao);
    gl.drawElements(gl.TRIANGLES, this.rocketCount, gl.UNSIGNED_SHORT, 0);
  }

  /** The studio round the scene, for whatever reflects it. */
  private studio(P: Program) {
    const gl = this.gl;
    const L = this.look;
    gl.uniform3fv(P.u.uEnvSky, L.envSky);
    gl.uniform3fv(P.u.uEnvGnd, L.envGnd);
    // the key softbox stands above and behind: flat metal near the processor catches its edge, so the lid and the
    // traces run from bright to dark across the picture, as in a photograph
    gl.uniform3fv(P.u.uBox1Dir, norm([-0.5, 0.95, -0.42]));
    gl.uniform3fv(P.u.uBox1, L.box1);
    gl.uniform3fv(P.u.uBox2Dir, norm([0.9, 0.3, -0.3]));
    gl.uniform3fv(P.u.uBox2, L.box2);
    gl.uniform3fv(P.u.uStripN, norm([0.7, 0, -0.7]));
    gl.uniform3fv(P.u.uStrip, L.strip);
  }

  frame(nowMs: number) {
    if (this.dead || this.failed || !this.sceneT) return;
    const gl = this.gl;
    if (gl.isContextLost()) return;
    if (this.t0 < 0) {
      this.t0 = nowMs;
      this.last = nowMs;
    }
    this.t = (nowMs - this.t0) / 1000;
    const dt = clamp((nowMs - this.last) / 1000, 0, 0.05);
    this.last = nowMs;

    this.updateCamera(this.t);
    this.simulate(dt);
    this.poseRocket(dt);
    const S = this.scene;
    this.blocks.forEach((_, i) => {
      const bl = S.blocks[i];
      const s = this.screenOf(bl.c);
      const e = this.screenOf(add(bl.c, [bl.half, 0, bl.half]));
      this.screenB[i * 3] = s[0];
      this.screenB[i * 3 + 1] = s[1];
      this.screenB[i * 3 + 2] = s[2] > 0 ? 1 : 0;
      this.pickR[i] = Math.max(16, Math.hypot(e[0] - s[0], e[1] - s[1]) * 1.15);
    });


    const { pl, plc, n: npl } = this.emissive();
    for (const b of Object.values(this.batches)) {
      gl.bindBuffer(gl.ARRAY_BUFFER, b.ebuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, b.emit);
    }
    const opaque = [
      [this.batches.boxes, 0],
      [this.batches.cyls, 1],
    ] as const;

    const depthPass = (fb: WebGLFramebuffer, size: number, vp: M4, offset: boolean, list: [Batch, number][]) => {
      const P = this.progs.shadow;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.viewport(0, 0, size, size);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      if (offset) {
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(1.5, 2);
      }
      gl.useProgram(P.p);
      gl.uniformMatrix4fv(P.u.uVP, false, vp);
      for (const [b, count] of list) {
        gl.bindVertexArray(b.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, b.n, gl.UNSIGNED_SHORT, 0, count);
      }
      gl.disable(gl.POLYGON_OFFSET_FILL);
    };
    if (this.shadowDirty) {
      depthPass(this.shadowFb, SHADOW_SZ, this.shadowVP, true, opaque.map(([b]) => [b, b.count]));
      this.shadowDirty = false;
    }
    if (this.heightDirty) {
      // the board and what stands on it; the launch pad stands too high to shade anything
      depthPass(this.heightFb, this.small ? 1024 : 2048, this.heightVP, false, [
        [this.batches.boxes, this.batches.boxes.count],
        [this.batches.cyls, S.lowCyls],
      ]);
      this.heightDirty = false;
    }

    const W = this.canvas.width;
    const H = this.canvas.height;
    const L = this.look;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.msFb);
    gl.viewport(0, 0, W, H);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.clearBufferfv(gl.COLOR, 0, [this.fog[0], this.fog[1], this.fog[2], this.hdr ? 1000 : 1]);
    gl.clearBufferfv(gl.DEPTH, 0, [1]);

    const M = this.progs.main;
    gl.useProgram(M.p);
    const u = M.u;
    gl.uniformMatrix4fv(u.uVP, false, this.cam.vp);
    gl.uniform3fv(u.uCam, this.cam.pos);
    gl.uniform3fv(u.uAlb, new Float32Array(MAT_ORDER.flatMap((k) => L.mat[k][0])));
    gl.uniform2fv(u.uMR, new Float32Array(MAT_ORDER.flatMap((k) => [L.mat[k][1], L.mat[k][2]])));
    gl.uniform3fv(u.uInk, L.ink);
    gl.uniform3fv(u.uCu, L.cu);
    gl.uniform1f(u.uPoolK, L.poolK);
    gl.uniform1f(u.uAOK, L.aoK);
    gl.uniform3fv(u.uSunDir, L.sun);
    gl.uniform3fv(u.uSunCol, L.sunCol);
    gl.uniform3fv(u.uSkyAmb, L.skyAmb);
    gl.uniform3fv(u.uGndAmb, L.gndAmb);
    gl.uniform3fv(u.uFog, this.fog);
    this.studio(M);
    gl.uniform1f(u.uFogNear, this.cam.dist + 4);
    gl.uniform1f(u.uFogFar, this.cam.dist + 70);
    gl.uniform1f(u.uPoolR, L.poolR);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.uniform1i(u.uShadow, 0);
    gl.uniformMatrix4fv(u.uShadowVP, false, this.shadowVP);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.decalTex);
    gl.uniform1i(u.uDecal, 1);
    const dk = 0.95 * this.power;
    gl.uniform3fv(u.uDecalA, [LIME[0] * dk, LIME[1] * dk, LIME[2] * dk]);
    gl.uniform3fv(u.uDecalB, [PALE[0] * dk, PALE[1] * dk, PALE[2] * dk]);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.heightTex);
    gl.uniform1i(u.uHeight, 2);
    gl.uniformMatrix4fv(u.uHeightVP, false, this.heightVP);
    gl.uniform2f(u.uHeightRange, 29, -10); // the height camera stands at y = 30, near 1, far 40
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.printTex);
    gl.uniform1i(u.uPrint, 3);
    gl.uniform1f(u.uPrintR, S.printR);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.faceTex);
    gl.uniform1i(u.uFaces, 4);
    gl.uniform4fv(u.uFace, new Float32Array(this.faces.flatMap((f) => [f.on, f.sweep, f.open, f.gain])));
    gl.uniform3fv(u.uFaceCol, new Float32Array(this.faces.flatMap((f) => f.col)));
    gl.uniform1f(u.uExposure, L.exposure);
    gl.uniform1f(u.uFocus, this.cam.dist);
    this.sign.uniforms(u);
    gl.uniform4fv(u.uPL, pl);
    gl.uniform3fv(u.uPLc, plc);
    gl.uniform1i(u.uNPL, npl);
    for (const [b, kind] of opaque) {
      gl.uniform1i(u.uKind, kind);
      gl.bindVertexArray(b.vao);
      gl.drawElementsInstanced(gl.TRIANGLES, b.n, gl.UNSIGNED_SHORT, 0, b.count);
    }
    this.drawRocket();

    // the glass case: what it lets through (multiplied), then what it reflects (added). Neither writes depth or
    // the depth-carrying alpha.
    gl.enable(gl.BLEND);
    gl.depthMask(false);
    gl.colorMask(true, true, true, false);
    gl.enable(gl.CULL_FACE);
    const G = this.progs.glass;
    gl.useProgram(G.p);
    gl.uniformMatrix4fv(G.u.uVP, false, this.cam.vp);
    gl.uniform3fv(G.u.uCam, this.cam.pos);
    this.studio(G);
    const gk = (0.8 + 0.7 * this.rk.thrust + 1.6 * this.sign.surge) * this.power;
    const led = ramp(0.12);
    gl.uniform3fv(G.u.uGlow, [led[0] * gk, led[1] * gk, led[2] * gk]);
    gl.uniform1f(G.u.uBaseY, S.shellBox.base);
    gl.uniform1f(G.u.uTop, S.shellBox.top);
    gl.uniform1f(G.u.uEdge, 0.07);
    gl.bindVertexArray(this.batches.glass.vao);
    for (const face of [gl.FRONT, gl.BACK]) {
      gl.cullFace(face);
      gl.uniform1f(G.u.uPass, 0);
      gl.blendFunc(gl.ZERO, gl.SRC_COLOR);
      gl.drawElementsInstanced(gl.TRIANGLES, this.batches.glass.n, gl.UNSIGNED_SHORT, 0, 1);
      gl.uniform1f(G.u.uPass, 1);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.drawElementsInstanced(gl.TRIANGLES, this.batches.glass.n, gl.UNSIGNED_SHORT, 0, 1);
    }
    gl.disable(gl.CULL_FACE);

    this.sign.draw(this.cam.vp, H / (2 * Math.tan(this.cam.fov / 2)), this.cam.dist, L.glow * this.power);
    const ns = this.sprites();
    if (ns) {
      gl.blendFunc(gl.ONE, gl.ONE);
      const SP = this.progs.sprite;
      gl.useProgram(SP.p);
      gl.uniformMatrix4fv(SP.u.uVP, false, this.cam.vp);
      gl.uniform1f(SP.u.uPxs, H / (2 * Math.tan(this.cam.fov / 2)));
      gl.bindVertexArray(this.spriteVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.spriteBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.spriteData, 0, ns * 7);
      gl.drawArrays(gl.POINTS, 0, ns);
    }
    gl.colorMask(true, true, true, true);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);

    const st = this.sceneT;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msFb);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, st.fb);
    gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST);

    gl.bindVertexArray(this.quad);
    const pass = (P: Program, src: WebGLTexture, sw: number, sh: number, dst: Target | null, extra?: (p: Program) => void) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst ? dst.fb : null);
      gl.viewport(0, 0, dst ? dst.w : W, dst ? dst.h : H);
      gl.useProgram(P.p);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, src);
      gl.uniform1i(P.u.uTex ?? P.u.uScene, 0);
      if (P.u.uTexel) gl.uniform2f(P.u.uTexel, 1 / sw, 1 / sh);
      extra?.(P);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const bl = this.bloom;
    pass(this.progs.pre, st.tex, W, H, bl[0], (P) => gl.uniform1f(P.u.uThr, this.hdr ? L.thr : Math.min(0.8, L.thr)));
    for (let i = 0; i < bl.length - 1; i++) pass(this.progs.down, bl[i].tex, bl[i].w, bl[i].h, bl[i + 1]);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = bl.length - 1; i > 0; i--) pass(this.progs.up, bl[i].tex, bl[i].w, bl[i].h, bl[i - 1], (P) => gl.uniform1f(P.u.uK, 0.78));
    gl.disable(gl.BLEND);

    const C = this.progs.comp;
    pass(C, st.tex, W, H, null, () => {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, bl[0].tex);
      gl.uniform1i(C.u.uBloom, 1);
      gl.uniform2f(C.u.uRes, W, H);
      gl.uniform1f(C.u.uFocus, this.cam.dist);
      gl.uniform1f(C.u.uDof, this.hdr ? 0.75 : 0);
      gl.uniform1f(C.u.uMaxPx, 12 * this.dpr);
      gl.uniform1f(C.u.uBloomK, L.bloomK);
      gl.uniform1f(C.u.uExposure, L.exposure);
      gl.uniform1f(C.u.uTime, this.t);
      gl.uniform1f(C.u.uCA, L.ca * this.dpr);
      gl.uniform1f(C.u.uGrain, L.grain);
    });
    gl.bindVertexArray(null);
  }
}

