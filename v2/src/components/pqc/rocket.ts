// The XLaunch rocket as a mesh: the mark's own outlines (brand/mark-shape.ts) raised like machined plates, with a bevel round
// every edge. The hull stands proud of the fins and the jets sit further back, so the mark has depth as it turns.
// Only the shape is here; the engine shades it (ROCKET_FS).

import { MARK_RINGS, MARK_VIEW, type MarkPart } from "@/components/brand/mark-shape";

type V2 = [number, number];

/** How each part is raised: where its face and its back are (z), how wide its bevel is, and its id for the shader.
 *  The half-size of the mark is 1. */
const PARTS: Record<MarkPart, { id: number; front: number; back: number; bevel: number }> = {
  hull: { id: 0, front: 0.17, back: -0.15, bevel: 0.022 },
  window: { id: 1, front: 0.12, back: -0.1, bevel: 0.018 },
  fins: { id: 2, front: 0.11, back: -0.17, bevel: 0.022 },
  jetL: { id: 3, front: 0.04, back: -0.12, bevel: 0.013 },
  jetM: { id: 3, front: 0.04, back: -0.12, bevel: 0.013 },
  jetR: { id: 3, front: 0.04, back: -0.12, bevel: 0.013 },
};

/** The mark's own axis, nose up and to the right, and the mouths of its three jets (in mesh units). */
export const NOSE: V2 = [Math.SQRT1_2, Math.SQRT1_2];

const S = 2 / MARK_VIEW[2];
/** From the picture (y down) to the mesh: y up, the middle of the picture at the origin. */
const place = (p: readonly [number, number]): V2 => [(p[0] - MARK_VIEW[0] - MARK_VIEW[2] / 2) * S, -(p[1] - MARK_VIEW[1] - MARK_VIEW[3] / 2) * S];

const cross = (a: V2, b: V2) => a[0] * b[1] - a[1] * b[0];
const minus = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]];
const area = (r: V2[]) => r.reduce((s, p, i) => s + cross(p, r[(i + 1) % r.length]), 0) / 2;

/** A counter-clockwise ring moved in by `d`, point for point. An edge too short to survive (a tight corner's) shrinks
 *  to the point its neighbours meet in, so the result never crosses itself. */
function inset(ring: V2[], d: number): V2[] {
  const n = ring.length;
  const dir = ring.map((p, i) => {
    const e = minus(ring[(i + 1) % n], p);
    const l = Math.hypot(e[0], e[1]) || 1;
    return [e[0] / l, e[1] / l] as V2;
  });
  // the inside is on the left of every edge
  const at = ring.map((p, i) => [p[0] - dir[i][1] * d, p[1] + dir[i][0] * d] as V2);
  const alive = Array<boolean>(n).fill(true);
  const before = (i: number) => {
    let k = (i - 1 + n) % n;
    while (!alive[k]) k = (k - 1 + n) % n;
    return k;
  };
  const after = (i: number) => {
    let k = (i + 1) % n;
    while (!alive[k]) k = (k + 1) % n;
    return k;
  };
  /** Where the moved lines of edges a and b meet; b's own start when they are all but parallel. */
  const meet = (a: number, b: number): V2 => {
    const c = cross(dir[a], dir[b]);
    if (Math.abs(c) < 1e-3) return at[b];
    const t = cross(minus(at[b], at[a]), dir[b]) / c;
    return [at[a][0] + dir[a][0] * t, at[a][1] + dir[a][1] * t];
  };
  for (let left = n; left > 3; left--) {
    let worst = -1;
    let least = 0;
    for (let i = 0; i < n; i++) {
      if (!alive[i]) continue;
      const e = minus(meet(i, after(i)), meet(before(i), i));
      const l = e[0] * dir[i][0] + e[1] * dir[i][1];
      if (l < least) {
        least = l;
        worst = i;
      }
    }
    if (worst < 0) break;
    alive[worst] = false;
  }
  return ring.map((_, i) => {
    const b = alive[i] ? i : after(i);
    return meet(before(b), b);
  });
}

/** Ear clipping: triangles over a simple counter-clockwise ring, as indices into it. */
function clip(ring: V2[]): number[] {
  const left: number[] = [];
  ring.forEach((p, i) => {
    const q = ring[left[left.length - 1]];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6) left.push(i);
  });
  const [f, l] = [ring[left[0]], ring[left[left.length - 1]]];
  if (left.length > 1 && Math.hypot(f[0] - l[0], f[1] - l[1]) < 1e-6) left.pop();
  const out: number[] = [];
  while (left.length > 3) {
    let cut = -1;
    for (let k = 0; k < left.length && cut < 0; k++) {
      const [ia, ib, ic] = [left[(k + left.length - 1) % left.length], left[k], left[(k + 1) % left.length]];
      const [a, b, c] = [ring[ia], ring[ib], ring[ic]];
      if (cross(minus(b, a), minus(c, b)) <= 1e-12) continue;
      const holds = left.some((j) => {
        if (j === ia || j === ib || j === ic) return false;
        const p = ring[j];
        return cross(minus(b, a), minus(p, a)) >= 0 && cross(minus(c, b), minus(p, b)) >= 0 && cross(minus(a, c), minus(p, c)) >= 0;
      });
      if (!holds) cut = k;
    }
    // only straight runs are left: drop a point of one
    if (cut < 0) {
      left.splice(0, 1);
      continue;
    }
    out.push(left[(cut + left.length - 1) % left.length], left[cut], left[(cut + 1) % left.length]);
    left.splice(cut, 1);
  }
  if (left.length === 3) out.push(...left);
  return out;
}

/** Positions, normals and (kind, place round the edge, part) per vertex. Kind: 0 face, 1 bevel, 2 side. */
export function buildRocket() {
  const P: number[] = [];
  const N: number[] = [];
  const A: number[] = [];
  const I: number[] = [];
  const vert = (x: number, y: number, z: number, n: [number, number, number], kind: number, u: number, part: number) => {
    P.push(x, y, z);
    N.push(...n);
    A.push(kind, u, part);
    return P.length / 3 - 1;
  };
  const quad = (a: number, b: number, c: number, d: number) => I.push(a, b, c, a, c, d);
  for (const [name, raw] of Object.entries(MARK_RINGS) as [MarkPart, readonly (readonly [number, number])[]][]) {
    const { id, front, back, bevel } = PARTS[name];
    let ring = raw.map(place);
    if (area(ring) < 0) ring = ring.reverse();
    const n = ring.length;
    const hi = inset(ring, bevel);
    const face = clip(hi);
    // the two faces
    for (const [z, nz] of [
      [front, 1],
      [back, -1],
    ]) {
      const base = P.length / 3;
      for (const p of hi) vert(p[0], p[1], z, [0, 0, nz], 0, 0, id);
      for (const t of face) I.push(base + t);
    }
    // the edge: a point keeps one normal across a gentle turn (a round corner) and gets two at a sharp one
    const dir = ring.map((p, i) => {
      const e = minus(ring[(i + 1) % n], p);
      const l = Math.hypot(e[0], e[1]) || 1;
      return [e[0] / l, e[1] / l] as V2;
    });
    const out = dir.map((d) => [d[1], -d[0]] as V2);
    const soft = (i: number, own: number): V2 => {
      const [a, b] = [out[(i - 1 + n) % n], out[i]];
      if (a[0] * b[0] + a[1] * b[1] < 0.8) return out[own];
      const m: V2 = [a[0] + b[0], a[1] + b[1]];
      const l = Math.hypot(m[0], m[1]) || 1;
      return [m[0] / l, m[1] / l];
    };
    const run = [0];
    for (let i = 0; i < n; i++) {
      const e = minus(ring[(i + 1) % n], ring[i]);
      run.push(run[i] + Math.hypot(e[0], e[1]));
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const [a, b, ah, bh] = [ring[i], ring[j], hi[i], hi[j]];
      const [na, nb] = [soft(i, i), soft(j, i)];
      const [ua, ub] = [run[i] / run[n], run[i + 1] / run[n]];
      const tilt = (v: V2, z: number): [number, number, number] => [v[0] * Math.SQRT1_2, v[1] * Math.SQRT1_2, z * Math.SQRT1_2];
      quad(
        vert(ah[0], ah[1], front, tilt(na, 1), 1, ua, id),
        vert(a[0], a[1], front - bevel, tilt(na, 1), 1, ua, id),
        vert(b[0], b[1], front - bevel, tilt(nb, 1), 1, ub, id),
        vert(bh[0], bh[1], front, tilt(nb, 1), 1, ub, id),
      );
      quad(
        vert(a[0], a[1], front - bevel, [na[0], na[1], 0], 2, ua, id),
        vert(a[0], a[1], back + bevel, [na[0], na[1], 0], 2, ua, id),
        vert(b[0], b[1], back + bevel, [nb[0], nb[1], 0], 2, ub, id),
        vert(b[0], b[1], front - bevel, [nb[0], nb[1], 0], 2, ub, id),
      );
      quad(
        vert(a[0], a[1], back + bevel, tilt(na, -1), 1, ua, id),
        vert(ah[0], ah[1], back, tilt(na, -1), 1, ua, id),
        vert(bh[0], bh[1], back, tilt(nb, -1), 1, ub, id),
        vert(b[0], b[1], back + bevel, tilt(nb, -1), 1, ub, id),
      );
    }
  }
  return { pos: new Float32Array(P), nrm: new Float32Array(N), aux: new Float32Array(A), idx: new Uint16Array(I) };
}

/** The mouths of the three jets: the middle of each one's outline, and how wide it is, in mesh units. */
export const JETS: { at: V2; end: V2; w: number }[] = (["jetL", "jetM", "jetR"] as const).map((k) => {
  const ring = MARK_RINGS[k].map(place);
  const along = (p: V2) => p[0] * NOSE[0] + p[1] * NOSE[1];
  const side = (p: V2) => p[0] * -NOSE[1] + p[1] * NOSE[0];
  const lo = Math.min(...ring.map(along));
  const hi = Math.max(...ring.map(along));
  // the lower third of the jet is where its flame comes out
  const foot = ring.filter((p) => along(p) < lo + (hi - lo) * 0.45);
  const [s0, s1] = [Math.min(...foot.map(side)), Math.max(...foot.map(side))];
  const to = (a: number, s: number): V2 => [a * NOSE[0] - s * NOSE[1], a * NOSE[1] + s * NOSE[0]];
  return { at: to(lo + (hi - lo) * 0.5, (s0 + s1) / 2), end: to(lo, (s0 + s1) / 2), w: s1 - s0 };
});
