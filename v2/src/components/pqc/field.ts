import { boxMesh, lookAt, mul, perspective, program, type M4, type Program, type V3 } from "./gl";
import { HEAD } from "./shaders";

// A signature in 3D: one bar for each of its 3,309 bytes, as tall as the byte is big. When another signature comes in,
// the bars change over in a wave; when the text it was made for is changed, the whole field turns red and sinks, because
// not one byte of it fits any more. WebGL2, one draw call for the bars and one for their glow.

export type FieldTone = "ok" | "bad" | "idle";
export type FieldColors = { deep: V3; lime: V3; light: V3; red: V3 };

const COLS = 83;
const ROWS = 40;
const N = COLS * ROWS;

const COMMON = `
layout(location=2) in vec3 aC;  // x, z, a random number of its own
layout(location=3) in vec3 aV;  // level 0-1, heat, red
uniform mat4 uVP;
uniform float uT;
uniform vec3 uPtr;               // where the pointer is over the field, and how much it counts
uniform vec2 uHalf;
float tallOf(){
  vec2 n = aC.xy / uHalf;
  // a ridge right of the middle: the words stand on the left
  float ridge = 0.34 + 0.66 * exp(-(pow(n.x - 0.24, 2.0) / 0.42 + pow(n.y + 0.1, 2.0) / 0.55));
  vec2 d = aC.xy - uPtr.xy;
  float lift = uPtr.z * exp(-dot(d, d) / 16.0);
  float breath = 0.05 * sin(uT * 0.7 + aC.x * 0.19 + aC.y * 0.31) + 0.03 * sin(uT * 1.9 + aC.z * 6.28);
  return 0.2 + (pow(aV.x, 1.55) * 6.6 + breath) * ridge + lift * (0.5 + 1.5 * aV.x);
}`;

const BAR_VS =
  HEAD +
  `
layout(location=0) in vec3 aP;
layout(location=1) in vec3 aN;` +
  COMMON +
  `
out vec3 vW; out vec3 vN; out vec2 vQ; out float vUp; flat out vec3 vV; flat out float vTall; flat out float vSeed; out vec2 vCell;
void main(){
  float tall = tallOf();
  vec3 p = vec3(aC.x + aP.x * 0.41, (aP.y * 0.5 + 0.5) * tall, aC.y + aP.z * 0.41);
  vW = p; vN = aN; vV = aV; vTall = tall; vSeed = aC.z; vCell = aC.xy / uHalf;
  vQ = abs(aN.y) > 0.5 ? aP.xz : vec2(abs(aN.x) > 0.5 ? aP.z : aP.x, 0.0);
  vUp = aP.y * 0.5 + 0.5;
  gl_Position = uVP * vec4(p, 1.0);
}`;

const TINT = `
uniform vec3 uDeep; uniform vec3 uLime; uniform vec3 uLight; uniform vec3 uRed;
vec3 tint(vec3 v){
  vec3 c = mix(uDeep, uLime, smoothstep(0.15, 0.68, v.x));
  c = mix(c, uLight, smoothstep(0.76, 1.0, v.x));
  return mix(c, uRed * (0.55 + 0.6 * v.x), v.z);
}
float fade(vec2 c){ return smoothstep(1.02, 0.5, length(c * vec2(0.96, 1.0))); }`;

const BAR_FS =
  HEAD +
  TINT +
  `
in vec3 vW; in vec3 vN; in vec2 vQ; in float vUp; flat in vec3 vV; flat in float vTall; flat in float vSeed; in vec2 vCell;
uniform vec3 uEye;
uniform float uT;
out vec4 o;
void main(){
  float a = fade(vCell);
  if (a < 0.004) discard;
  vec3 n = normalize(vN);
  vec3 e = normalize(uEye - vW);
  vec3 c = tint(vV);
  float v = vV.x;
  // the light: from behind on the left, and a band of it that crosses the field now and then
  vec3 l = normalize(vec3(-0.5, 0.72, -0.48));
  float band = exp(-pow(vW.x * 0.55 + vW.z - mix(-70.0, 70.0, fract(uT * 0.045)), 2.0) / 46.0);
  vec3 metal = vec3(0.036, 0.041, 0.037);
  vec3 col;
  if (n.y > 0.5) {
    float edge = max(abs(vQ.x), abs(vQ.y));
    float w = fwidth(edge) * 1.4;
    float rim = smoothstep(0.80 - w, 0.80 + w, edge);
    float spec = pow(max(dot(reflect(-l, n), e), 0.0), 18.0);
    col = metal * 1.9 + c * (0.05 + 0.62 * v * v);
    col = mix(col, c * (0.30 + 0.95 * v), rim);
    col += vec3(0.9, 1.0, 0.82) * (spec * 0.35 + band * (0.05 + 0.16 * v));
  } else {
    float lit = 0.35 + 0.65 * max(dot(n, normalize(vec3(-0.75, 0.2, 0.62))), 0.0);
    float deepDown = smoothstep(0.0, 2.6, vW.y);
    float side = smoothstep(0.86, 1.0, abs(vQ.x));
    col = metal * lit * (0.4 + 0.9 * deepDown);
    col += c * pow(vUp, 2.6) * (0.05 + 0.42 * v) * lit * 1.5;
    col += c * side * (0.03 + 0.18 * vUp * v);
    float rim = smoothstep(vTall - 0.09, vTall, vW.y);
    col += c * rim * (0.12 + 0.75 * v);
    col += vec3(0.9, 1.0, 0.82) * band * 0.05 * vUp;
  }
  col += mix(uLight, uRed, vV.z) * vV.y * (0.25 + 0.75 * vUp) * 0.85;
  // the far side sinks into the dark
  col *= mix(0.34, 1.0, smoothstep(-24.0, 12.0, vW.z));
  col = col / (1.0 + max(col.r, max(col.g, col.b)) * 0.18);
  col = pow(col, vec3(0.4545));
  o = vec4(col * a, a);
}`;

// The glow over the brightest bars: soft round spots, added on top.
const GLOW_VS =
  HEAD +
  `
layout(location=0) in vec3 aP;` +
  COMMON +
  `
uniform vec3 uRight; uniform vec3 uUp;
out vec2 vQ; flat out vec3 vV; flat out float vK; out vec2 vCell;
void main(){
  float k = pow(clamp((aV.x - 0.72) / 0.28, 0.0, 1.0), 1.6) * 0.5 + aV.y * 0.55;
  vec3 at = vec3(aC.x, tallOf() + 0.1, aC.y);
  float r = k > 0.01 ? 1.5 + 1.8 * aV.x : 0.0;
  vQ = aP.xy; vV = aV; vK = k; vCell = aC.xy / uHalf;
  gl_Position = uVP * vec4(at + (uRight * aP.x + uUp * aP.y) * r, 1.0);
}`;
const GLOW_FS =
  HEAD +
  TINT +
  `
in vec2 vQ; flat in vec3 vV; flat in float vK; in vec2 vCell;
out vec4 o;
void main(){
  float d = dot(vQ, vQ);
  if (d > 1.0) discard;
  float g = exp(-d * 4.2) * (1.0 - d);
  o = vec4(tint(vV) * g * vK * 0.34 * fade(vCell), 0.0);
}`;

export class FieldEngine {
  private gl: WebGL2RenderingContext;
  private bars!: Program;
  private glow!: Program;
  private vao!: WebGLVertexArrayObject;
  private quad!: WebGLVertexArrayObject;
  private live!: WebGLBuffer;
  private buffers: WebGLBuffer[] = [];
  private count = 0;
  private cells = new Float32Array(N * 3);
  private vals = new Float32Array(N * 3);
  private target = new Float32Array(N);
  /** When each bar changes over, in seconds. */
  private due = new Float32Array(N);
  private tone: FieldTone = "idle";
  private bytes: Uint8Array | null = null;
  private scanning = false;
  private t = 0;
  private last = 0;
  private eye: V3 = [0, 20, 40];
  private vp: M4 = new Float32Array(16);
  private right: V3 = [1, 0, 0];
  private up: V3 = [0, 1, 0];
  private fov = 0.55;
  private aim: V3 = [0, 0, 0];
  private ptr = { x: 0, z: 0, k: 0, on: false, sx: 0, sy: 0 };
  private lean = { x: 0, y: 0 };
  private w = 0;
  private h = 0;

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly colors: FieldColors,
    /** No motion: every change is there at once. */
    readonly still: boolean,
  ) {
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: "high-performance" });
    if (!gl) throw new Error("no webgl2");
    this.gl = gl;
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    // back to front, so what fades out at the edge blends over what stands behind it
    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < COLS; c++) {
        const i = r * COLS + c;
        this.cells[i * 3] = c - (COLS - 1) / 2;
        this.cells[i * 3 + 1] = r - (ROWS - 1) / 2;
        this.cells[i * 3 + 2] = rnd();
      }
    this.build();
    this.change(0);
  }

  /** Programs and buffers; again after the browser took the context away. */
  build() {
    const gl = this.gl;
    this.bars = program(gl, BAR_VS, BAR_FS);
    this.glow = program(gl, GLOW_VS, GLOW_FS);
    const m = boxMesh();
    this.buffers = [];
    const buf = (data: AllowSharedBufferSource, target: number, usage: number) => {
      const b = gl.createBuffer()!;
      this.buffers.push(b);
      gl.bindBuffer(target, b);
      gl.bufferData(target, data, usage);
      return b;
    };
    const cells = () => {
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(2, 1);
    };
    const values = () => {
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 3, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(3, 1);
    };
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    buf(m.pos, gl.ARRAY_BUFFER, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    buf(m.nrm, gl.ARRAY_BUFFER, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
    const at = buf(this.cells, gl.ARRAY_BUFFER, gl.STATIC_DRAW);
    cells();
    this.live = buf(this.vals, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW);
    values();
    // the box's underside and back are never seen
    const idx = Array.from(m.idx).filter((_, i) => ![3, 5].includes(Math.floor(i / 6)));
    this.count = idx.length;
    buf(new Uint16Array(idx), gl.ELEMENT_ARRAY_BUFFER, gl.STATIC_DRAW);

    this.quad = gl.createVertexArray()!;
    gl.bindVertexArray(this.quad);
    buf(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), gl.ARRAY_BUFFER, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, at);
    cells();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.live);
    values();
    gl.bindVertexArray(null);
  }

  /** What the field shows. `from` is where the change starts, 0-1 from left to right. */
  set(bytes: Uint8Array | null, tone: FieldTone, scanning: boolean, from = 0) {
    this.scanning = scanning;
    if (bytes === this.bytes && tone === this.tone) return;
    this.bytes = bytes;
    this.tone = tone;
    this.change(from);
  }
  private change(from: number) {
    const b = this.bytes;
    const low = this.tone === "bad" ? 0.55 : 1;
    const ox = (from - 0.5) * COLS;
    for (let i = 0; i < N; i++) {
      this.target[i] = b && i < b.length ? (b[i] / 255) * low : 0.05;
      const dx = Math.abs(this.cells[i * 3] - ox);
      this.due[i] = this.still ? 0 : this.t + dx * 0.0085 + Math.abs(this.cells[i * 3 + 1]) * 0.004 + this.cells[i * 3 + 2] * 0.12;
    }
  }

  /** The pointer over the canvas, in CSS pixels; null when it left. */
  point(p: { x: number; y: number } | null) {
    this.ptr.on = !!p;
    if (!p) return;
    this.ptr.sx = (p.x / this.w) * 2 - 1;
    this.ptr.sy = 1 - (p.y / this.h) * 2;
  }
  /** The byte under the pointer, or -1. */
  picked(): number {
    if (!this.ptr.on || !this.bytes) return -1;
    const c = Math.round(this.ptr.x + (COLS - 1) / 2);
    const r = Math.round(this.ptr.z + (ROWS - 1) / 2);
    const i = r * COLS + c;
    return c >= 0 && c < COLS && r >= 0 && r < ROWS && i < this.bytes.length ? i : -1;
  }

  resize(w: number, h: number, dpr: number) {
    this.w = w;
    this.h = h;
    const pw = Math.max(1, Math.round(w * dpr));
    const ph = Math.max(1, Math.round(h * dpr));
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }
  }

  private camera(dt: number) {
    const aspect = this.w / Math.max(1, this.h);
    const wide = Math.min(1, Math.max(0, (aspect - 0.9) / 1.6)); // 0 on a phone, 1 on a wide screen
    const ease = 1 - Math.exp(-dt * 2.2);
    this.lean.x += ((this.ptr.on ? this.ptr.sx : 0) - this.lean.x) * ease;
    this.lean.y += ((this.ptr.on ? this.ptr.sy : 0) - this.lean.y) * ease;
    const turn = -0.3 + 0.05 * Math.sin(this.t * 0.11) + this.lean.x * 0.045;
    const rise = 0.5 - this.lean.y * 0.03;
    const far = 62 - 8 * wide;
    this.fov = 0.5;
    this.aim = [9 - 9 * wide, 0.5, 1 + 2 * wide];
    const flat = Math.cos(rise) * far;
    this.eye = [this.aim[0] + Math.sin(turn) * flat, Math.sin(rise) * far, this.aim[2] + Math.cos(turn) * flat];
    const view = lookAt(this.eye, this.aim);
    this.right = [view[0], view[4], view[8]];
    this.up = [view[1], view[5], view[9]];
    this.vp = mul(perspective(this.fov, aspect, 2, 160, 0, 0.1), view);
    if (!this.ptr.on) {
      this.ptr.k += (0 - this.ptr.k) * ease;
      return;
    }
    // where the pointer's ray meets the field
    const f = Math.tan(this.fov / 2);
    const fwd: V3 = [-view[2], -view[6], -view[10]];
    const dir = [0, 1, 2].map((i) => fwd[i] + this.right[i] * this.ptr.sx * f * aspect + this.up[i] * (this.ptr.sy + 0.1) * f);
    if (dir[1] > -0.02) return;
    const s = (1.6 - this.eye[1]) / dir[1];
    const k = 1 - Math.exp(-dt * 10);
    this.ptr.x += (this.eye[0] + dir[0] * s - this.ptr.x) * k;
    this.ptr.z += (this.eye[2] + dir[2] * s - this.ptr.z) * k;
    this.ptr.k += (1 - this.ptr.k) * ease;
  }

  private step(dt: number) {
    const { vals, target, due, cells } = this;
    const k = this.still ? 1 : 1 - Math.exp(-dt * 7);
    const cool = Math.exp(-dt * 3.4);
    const red = this.tone === "bad" ? 1 : 0;
    const line = this.scanning && !this.still ? ((this.t * 0.62) % 1.25) * COLS - COLS / 2 - 4 : Infinity;
    for (let i = 0; i < N; i++) {
      const j = i * 3;
      const x = cells[j];
      const seed = cells[j + 2];
      let want = target[i];
      if (red && !this.still) want += 0.07 * Math.sin(this.t * (5 + seed * 7) + seed * 90) * want * 2;
      if (due[i] <= this.t) {
        const gap = want - vals[j];
        if (due[i] > this.t - dt && !this.still) vals[j + 1] = Math.max(vals[j + 1], 0.75);
        vals[j] += gap * k;
        vals[j + 2] += (red - vals[j + 2]) * k;
      }
      vals[j + 1] *= cool;
      if (x < line && x > line - 3) vals[j + 1] = Math.max(vals[j + 1], 0.55 - (line - x) * 0.12);
    }
  }

  /** Draws one frame at a time given in seconds. */
  frame(now: number) {
    const dt = this.last ? Math.min(0.05, now - this.last) : 0.016;
    this.last = now;
    this.t += dt;
    this.camera(dt);
    this.step(dt);
    const gl = this.gl;
    if (gl.isContextLost()) return;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.live);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.vals);
    for (const p of [this.bars, this.glow]) {
      gl.useProgram(p.p);
      gl.uniformMatrix4fv(p.u.uVP, false, this.vp);
      gl.uniform1f(p.u.uT, this.still ? 6 : this.t);
      gl.uniform3f(p.u.uPtr, this.ptr.x, this.ptr.z, this.still ? 0 : this.ptr.k);
      gl.uniform2f(p.u.uHalf, COLS / 2, ROWS / 2);
      gl.uniform3fv(p.u.uDeep, this.colors.deep);
      gl.uniform3fv(p.u.uLime, this.colors.lime);
      gl.uniform3fv(p.u.uLight, this.colors.light);
      gl.uniform3fv(p.u.uRed, this.colors.red);
    }
    gl.useProgram(this.bars.p);
    gl.uniform3fv(this.bars.u.uEye, this.eye);
    gl.depthMask(true);
    gl.bindVertexArray(this.vao);
    gl.drawElementsInstanced(gl.TRIANGLES, this.count, gl.UNSIGNED_SHORT, 0, N);
    gl.useProgram(this.glow.p);
    gl.uniform3fv(this.glow.u.uRight, this.right);
    gl.uniform3fv(this.glow.u.uUp, this.up);
    gl.depthMask(false);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.bindVertexArray(this.quad);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, N);
    gl.depthMask(true);
    gl.bindVertexArray(null);
  }

  /** Frees what the engine made. The canvas keeps its context: React's StrictMode mounts twice on one canvas. */
  dispose() {
    const gl = this.gl;
    gl.deleteProgram(this.bars.p);
    gl.deleteProgram(this.glow.p);
    gl.deleteVertexArray(this.vao);
    gl.deleteVertexArray(this.quad);
    for (const b of this.buffers) gl.deleteBuffer(b);
  }
}
