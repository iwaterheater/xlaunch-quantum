import { useEffect, type DependencyList, type RefObject } from "react";
import { cssVar } from "@/lib/theme";

// What the launch page's particle scenes share (FeeScene.tsx, RoadScene.tsx): paths that packets of light run along,
// the glitter of a point, the page's colours, and the canvas loop.
// The loop draws at ~30 fps only while the canvas is on screen and the tab is visible, holds one still frame for
// prefers-reduced-motion, and wakes the scene while the pointer is over its card: faster, brighter, with a poke.

export type Pt = [number, number];

/** A polyline that packets travel along. */
export class Path {
  readonly cum: number[] = [0];
  readonly len: number;
  constructor(readonly pts: Pt[]) {
    for (let i = 1; i < pts.length; i++) this.cum.push(this.cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    this.len = this.cum[this.cum.length - 1];
  }
  at(d: number): Pt {
    const s = Math.max(0, Math.min(this.len, d));
    let i = 1;
    while (i < this.cum.length - 1 && this.cum[i] < s) i++;
    const k = (s - this.cum[i - 1]) / (this.cum[i] - this.cum[i - 1] || 1);
    const [ax, ay] = this.pts[i - 1];
    const [bx, by] = this.pts[i];
    return [ax + (bx - ax) * k, ay + (by - ay) * k];
  }
  reversed() {
    return new Path([...this.pts].reverse());
  }
}

/** Like a board trace: straight along x, a 45° run, straight again. `bend` places the 45° run. */
export function route(a: Pt, b: Pt, bend = 0.5): Path {
  const du = b[0] - a[0];
  const dv = b[1] - a[1];
  const run = Math.min(Math.abs(du), Math.abs(dv));
  const su = Math.sign(du) || 1;
  const sv = Math.sign(dv) || 1;
  const um = a[0] + (du - run * su) * bend;
  return new Path([a, [um, a[1]], [um + run * su, a[1] + run * sv], b]);
}

export interface Packet {
  path: Path;
  t0: number;
  dur: number;
  c: number;
  size: number;
  done?: () => void;
}

/** A point's glitter: mostly dark, now and then a sharp flash, each at its own pace. */
export const twinkle = (r: number, t: number, k = 1) => Math.pow(0.5 + 0.5 * Math.sin(t * (0.8 + r * 2.6) * k + r * 40), 14);

/** Mulberry32: the same layout every time for a card of the same size. */
export function seeded(seed: number) {
  let s = seed;
  return () => {
    let x = (s = (s + 0x6d2b79f5) | 0);
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** A colour as #rrggbb (or whatever the canvas makes of it). */
function norm(c: string, fallback: string) {
  const g = document.createElement("canvas").getContext("2d");
  if (!g) return fallback;
  g.fillStyle = fallback;
  g.fillStyle = c.trim() || fallback;
  return String(g.fillStyle);
}
function rgb(h: string) {
  return /^#[0-9a-f]{6}$/i.test(h) ? [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) : null;
}
export function mix(a: string, b: string, k: number) {
  const x = rgb(a);
  const y = rgb(b);
  if (!x || !y) return a;
  return (
    "#" +
    x
      .map((v, i) =>
        Math.round(v + (y[i] - v) * k)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}
/** A colour at an opacity; a colour it can't read is made fully transparent rather than painted solid. */
export function alpha(c: string, a: number) {
  const x = rgb(c);
  return x ? `rgba(${x.join(",")},${a})` : "rgba(0,0,0,0)";
}

/** The page's colours for the scenes. */
export function themeColors() {
  const v = (name: string, fb: string) => norm(cssVar(name), fb);
  return {
    white: "#f3f8e6",
    /** The launch button's gradient: pale lime, lime, deep green. */
    grad1: v("--grad-1", "#d3f97a"),
    grad2: v("--grad-2", "#a4de20"),
    grad3: v("--grad-3", "#5f9d12"),
    gold: v("--gold", "#ffd23f"),
    down: v("--down", "#ff5f45"),
    dust: "#7f9a86",
  };
}

/** A scene the loop can run. */
export interface Live {
  /** 0-1 while the pointer is over its card. */
  hover: number;
  /** The pointer, in the canvas's pixels. */
  px: number;
  py: number;
  update(t: number, dt: number): void;
  /** What happens the moment the pointer comes on. */
  poke(): void;
}

/**
 * Runs a scene on a canvas: sized to the canvas, rebuilt when it resizes.
 * `setup` returns how to make a scene for a size and how to paint it.
 * `hoverOf` picks the element whose hover wakes the scene (the canvas's parent by default).
 */
export function useLiveCanvas<S extends Live>(
  ref: RefObject<HTMLCanvasElement | null>,
  setup: () => { make: (w: number, h: number) => S; paint: (g: CanvasRenderingContext2D, s: S, t: number) => void },
  deps: DependencyList,
  hoverOf?: (cv: HTMLCanvasElement) => HTMLElement | null,
) {
  useEffect(() => {
    const cv = ref.current;
    const g = cv?.getContext("2d");
    const box = cv && (hoverOf?.(cv) ?? cv.parentElement);
    if (!cv || !g || !box) return;
    const { make, paint } = setup();
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let w = 0;
    let h = 0;
    let sc: S | null = null;
    let t = 0;
    let lastNow = 0;
    let raf = 0;
    let visible = true;
    let hov = 0;
    let hoverTo = 0;
    let px = 0;
    let py = 0;
    const sync = () => {
      if (!sc) return;
      sc.hover = hov;
      sc.px = px;
      sc.py = py;
    };

    const build = () => {
      w = cv.clientWidth;
      h = cv.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      sc = make(w, h);
      sync();
      // start mid-story, so nothing begins empty; the still frame is a moment from this run too
      t = 0;
      for (let i = 0; i < (reduced ? 200 : 75); i++) {
        t += 1 / 30;
        sc.update(t, 1 / 30);
      }
      paint(g, sc, t);
    };
    const loop = (now: number) => {
      raf = 0;
      if (!visible || document.hidden || !sc) return;
      raf = requestAnimationFrame(loop);
      if (now - lastNow < 32) return;
      const dt = lastNow ? Math.min(0.1, (now - lastNow) / 1000) : 1 / 30;
      lastNow = now;
      hov += (hoverTo - hov) * Math.min(1, dt * 4);
      sync();
      // under the pointer the story runs faster
      const sim = dt * (1 + 0.8 * hov);
      t += sim;
      sc.update(t, sim);
      paint(g, sc, t);
    };
    const kick = () => {
      if (!reduced && !raf && visible && !document.hidden) {
        lastNow = 0;
        raf = requestAnimationFrame(loop);
      }
    };

    build();
    const ro = new ResizeObserver(() => {
      if (cv.clientWidth !== w || cv.clientHeight !== h) build();
    });
    ro.observe(cv);
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      kick();
    });
    io.observe(cv);
    document.addEventListener("visibilitychange", kick);

    const at = (ev: PointerEvent) => {
      const r = cv.getBoundingClientRect();
      px = ev.clientX - r.left;
      py = ev.clientY - r.top;
    };
    const onEnter = (ev: PointerEvent) => {
      at(ev);
      hoverTo = 1;
      if (!sc) return;
      if (reduced) {
        // no motion: just the lit frame
        hov = 1;
        sync();
        paint(g, sc, t);
        return;
      }
      sc.poke();
      kick();
    };
    const onLeave = () => {
      hoverTo = 0;
      if (reduced && sc) {
        hov = 0;
        sync();
        paint(g, sc, t);
      }
    };
    box.addEventListener("pointerenter", onEnter);
    box.addEventListener("pointermove", at);
    box.addEventListener("pointerleave", onLeave);
    kick();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", kick);
      box.removeEventListener("pointerenter", onEnter);
      box.removeEventListener("pointermove", at);
      box.removeEventListener("pointerleave", onLeave);
    };
    // setup and hoverOf are fresh closures each render; what they read is in deps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
