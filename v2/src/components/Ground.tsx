import { useEffect, useRef } from "react";
import { useLiveChannel } from "@/lib/api";
import { GROUND_CELLS, GROUND_DOT, GROUND_PITCH, GROUND_TILE_CELLS } from "./brand/ground-cells";
import { cx } from "./ui";

// The page's ground: XLaunch's field of small squares, in islands. A few squares are always lighting up lime, flaring
// white or going out; every trade on the launchpad sends a ripple of them from somewhere on the screen, lime for a buy
// and red for a sell. One canvas the size of the window, fixed behind everything; only the squares that change are
// drawn, the rest is a picture that never repaints.
//
// It is a texture, felt more than seen: text and panels sit right on it, so how strong it may get is set here.

/** How bright the still squares are, and the ones that light up. */
const STILL = 0.0157;
const LIT = 0.14;

const PITCH = GROUND_PITCH;
const DOT = GROUND_DOT;
const TILE = GROUND_TILE_CELLS;

type Kind = "lime" | "flare" | "douse" | "sell";
interface Cell {
  x: number;
  y: number;
  kind: Kind;
  born: number;
  life: number;
  /** How bright it gets. */
  top: number;
}

const has = (cx: number, cy: number) => GROUND_CELLS[(((cy % TILE) + TILE) % TILE) * TILE + (((cx % TILE) + TILE) % TILE)] === "1";

/** The still pattern, one tile of it, as a picture for the CSS background. */
function tile(): string {
  const cv = document.createElement("canvas");
  const px = PITCH * TILE;
  cv.width = cv.height = px;
  const g = cv.getContext("2d")!;
  g.fillStyle = `rgba(248,249,248,${STILL})`;
  for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) if (has(x, y)) g.fillRect(x * PITCH, y * PITCH, DOT, DOT);
  return cv.toDataURL("image/png");
}

/** A still piece of the ground, for a block that covers the real one. */
export function GroundPatch({ className }: { className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current!.style.backgroundImage = `url(${tile()})`;
  }, []);
  return <div ref={ref} aria-hidden className={cx("pointer-events-none", className)} style={{ backgroundSize: PITCH * TILE }} />;
}

const COLORS: Record<Kind, string> = { lime: "164,222,32", sell: "255,95,69", flare: "248,249,248", douse: "10,10,10" };

export function Ground() {
  const back = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLCanvasElement>(null);
  const ripple = useRef<(buy: boolean, size: number) => void>(undefined);
  useLiveChannel("tape", (m) => {
    if (m.t === "tape") for (const x of (m.trades ?? []).slice(0, 4)) ripple.current?.(!!x.is_buy, Math.min(1, Math.log10(1 + x.eth * 20) / 3));
  });
  useEffect(() => {
    back.current!.style.backgroundImage = `url(${tile()})`;
    const cv = ref.current!;
    const g = cv.getContext("2d")!;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let W = 0;
    let H = 0;
    let cells: Cell[] = [];
    const seat = (): [number, number] => {
      for (let i = 0; i < 40; i++) {
        const x = Math.floor(Math.random() * Math.ceil(W / PITCH));
        const y = Math.floor(Math.random() * Math.ceil(H / PITCH));
        if (has(x, y)) return [x, y];
      }
      return [0, 0];
    };
    const wander = (kind: Kind, now: number, spread = 0): Cell => {
      const [x, y] = seat();
      const life = kind === "lime" ? 4 + Math.random() * 7 : 7 + Math.random() * 11;
      return { x, y, kind, born: now - spread * Math.random() * life, life, top: kind === "lime" ? LIT : kind === "flare" ? LIT * 0.3 : 1 };
    };
    const fill = (now: number) => {
      const k = Math.min(1.6, (W * H) / 1_300_000);
      const n = (x: number) => Math.round(x * k * (still ? 0.35 : 1));
      cells = [
        ...Array.from({ length: n(16) }, () => wander("lime", now, 1)),
        ...(still ? [] : [...Array.from({ length: n(16) }, () => wander("flare", now, 1)), ...Array.from({ length: n(24) }, () => wander("douse", now, 1))]),
      ];
    };
    const fit = () => {
      // one pixel for one: the squares stand on whole pixels, and a picture of the whole window is dear to send every time
      W = cv.width = innerWidth;
      H = cv.height = innerHeight;
      fill(performance.now() / 1000);
      if (still) paint(performance.now() / 1000);
    };
    /** A trade: a ring of squares lights up outwards from one spot. */
    const wave = (buy: boolean, size: number) => {
      const now = performance.now() / 1000;
      const [cx, cy] = seat();
      const R = 3 + Math.round(size * 5);
      for (let y = -R; y <= R; y++)
        for (let x = -R; x <= R; x++) {
          const d = Math.hypot(x, y);
          if (d > R + 0.3 || !has(cx + x, cy + y)) continue;
          cells.push({ x: cx + x, y: cy + y, kind: buy ? "lime" : "sell", born: now + d * 0.055, life: 1.5 + Math.random() * 0.9, top: LIT * 1.2 * (1 - d / (R + 2)) });
        }
      if (cells.length > 900) cells.splice(0, cells.length - 900);
    };
    const paint = (now: number) => {
      g.clearRect(0, 0, W, H);
      const next: Cell[] = [];
      for (const c of cells) {
        const u = (now - c.born) / c.life;
        if (u >= 1) {
          if (c.life > 3.9) next.push(wander(c.kind, now));
          continue;
        }
        next.push(c);
        if (u <= 0) continue;
        const a = c.top * (still ? 0.7 : Math.sin(Math.PI * Math.min(1, u)) ** 1.4);
        const x = c.x * PITCH;
        const y = c.y * PITCH;
        g.fillStyle = `rgba(${COLORS[c.kind]},${a})`;
        g.fillRect(x, y, DOT, DOT);
      }
      cells = next;
    };
    fit();
    // The squares fade over seconds, so ten pictures a second are plenty; a ripple runs smoother.
    let raf = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = (ms: number) => {
      paint(ms / 1000);
      timer = setTimeout(() => (raf = requestAnimationFrame(loop)), cells.some((c) => c.life < 3) ? 32 : 100);
    };
    if (!still) raf = requestAnimationFrame(loop);
    if (!still) ripple.current = wave;
    addEventListener("resize", fit);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(raf);
      removeEventListener("resize", fit);
      ripple.current = undefined;
    };
  }, []);
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-bg">
      <div ref={back} className="absolute inset-0" style={{ backgroundSize: PITCH * TILE }} />
      <canvas ref={ref} className="absolute inset-0 size-full [image-rendering:pixelated]" />
      <div className="ground-shade absolute inset-0" />
    </div>
  );
}
