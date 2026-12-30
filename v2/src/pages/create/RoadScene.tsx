import { useRef } from "react";
import { cx } from "@/components/ui";
import { alpha, Path, seeded, themeColors, twinkle, useLiveCanvas, type Live, type Packet, type Pt } from "./particles";

// The road to graduation on the launch page, in the particle chip's look (see FeeScene.tsx): the three steps joined
// by a bus of glittering traces, pins fanning out of each step, packets of light along them. It plays a token's life
// over and over:
// - launch: a transaction runs in to the first step, which flashes, and the token runs along the bus to its pool;
// - in pool: trades pour into the pool along its pins, lime buys and gold sells, and the bus to graduation lights up
//   as far as the curve has filled;
// - graduated: the last step flashes, a ring rolls out of it and the liquidity runs off to be locked. Then again.
// Under the pointer (anywhere over the block) it runs faster and brighter, and a rush of buys comes in.

/** The steps' icons: 36 px squares, spaced like the list's three columns with an 8 px gap. */
const GAP = 8;
const ICON = 36;
/** The canvas starts this far above the list, so the pins have room over the icons. */
const ABOVE = 20;
const CY = ABOVE + ICON / 2;

// colours: 0 pale lime (launch), 1 lime (the pool, buys), 2 near-white, 3 gold (sells, graduation), 4 dust
type Cols = [string, string, string, string, string];
const G = { board: 0, bus: 1, ahead: 2, pin: 3, dust: 4 } as const;

interface Dot {
  x: number;
  y: number;
  r: number;
  c: number;
  g: number;
  base: number;
  amp: number;
  /** On the bus to graduation: how far along it (0-1); on a pin: its step. */
  k: number;
}

class Road implements Live {
  hover = 0;
  px = 0;
  py = 0;
  dots: Dot[] = [];
  packets: Packet[] = [];
  /** How far the curve has filled, 0-1. */
  level = 0;
  /** Each step's flash. */
  flash = [0, 0, 0];
  /** When the graduation ring set off, or -1. */
  ringAt = -1;
  nodes: Pt[];
  now = 0;
  private rnd: () => number;
  private phase: "launch" | "trade" | "done" = "launch";
  private next = 0.3;
  private doneAt = 0;
  private bus1: Path;
  private aheadFrom: number;
  private aheadLen: number;
  private inLeft: Path;
  private outRight: Path[];
  private poolPins: Path[];

  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    this.rnd = seeded(Math.round(w * 17 + h));
    const cw = (w - 2 * GAP) / 3;
    this.nodes = [0, 1, 2].map((i) => [i * (cw + GAP) + cw / 2, CY] as Pt);
    const [n0, n1, n2] = this.nodes;
    const edge = ICON / 2 + 3;

    // the board under it all
    for (let x = 3; x < w; x += 6) for (let y = 3; y < h; y += 6) this.dot(x, y, this.rnd() < 0.2 ? 4 : 0, G.board, 0.025, 0.3);
    // the buses: three lanes from step to step, and out to the edges on both sides
    const lanes = [-3.5, 0, 3.5];
    const lane = (x0: number, x1: number, g: number, base: number, amp: number) =>
      lanes.forEach((o) => {
        for (let x = x0; x <= x1; x += 2.4) this.dot(x, CY + o, o ? 0 : 1, g, base, amp, (x - x0) / (x1 - x0 || 1));
      });
    lane(2, n0[0] - edge, G.bus, 0.06, 0.4);
    lane(n0[0] + edge, n1[0] - edge, G.bus, 0.12, 0.55);
    lane(n1[0] + edge, n2[0] - edge, G.ahead, 0.1, 0.5);
    lane(n2[0] + edge, w - 2, G.bus, 0.06, 0.4);
    this.inLeft = new Path([
      [0, CY],
      [n0[0] - edge, CY],
    ]);
    this.bus1 = new Path([
      [n0[0] + edge, CY],
      [n1[0] - edge, CY],
    ]);
    this.aheadFrom = n1[0] + edge;
    this.aheadLen = n2[0] - edge - this.aheadFrom;
    this.outRight = lanes.map(
      (o) =>
        new Path([
          [n2[0] + edge, CY + o],
          [w + 4, CY + o],
        ]),
    );

    // pins out of each step: up over the icon and a little down, bending outwards like a fan
    this.poolPins = [];
    this.nodes.forEach(([x], k) => {
      for (const dx of [-11, -4, 4, 11]) {
        const s = Math.sign(dx);
        const up = new Path([
          [x + dx, CY - ICON / 2 - 1],
          [x + dx, CY - ICON / 2 - 5],
          [x + dx + s * 9, CY - ICON / 2 - 14],
          [x + dx + s * 9, -3],
        ]);
        this.pin(up, k);
        if (k === 1) this.poolPins.push(up.reversed());
        if (Math.abs(dx) > 5) {
          const down = new Path([
            [x + dx, CY + ICON / 2 + 1],
            [x + dx + s * 6, CY + ICON / 2 + 7],
            [x + dx + s * 6, h + 3],
          ]);
          this.pin(down, k);
          if (k === 1) this.poolPins.push(down.reversed());
        }
      }
    });
    for (let i = 0; i < 10; i++) this.dot(this.rnd() * w, this.rnd() * h, 4, G.dust, 0.02, 0.9);
  }
  dot(x: number, y: number, c: number, g: number, base: number, amp: number, k = 0) {
    this.dots.push({ x, y, r: this.rnd(), c, g, base, amp, k });
  }
  pin(p: Path, node: number) {
    for (let d = 0; d <= p.len; d += 2.3) {
      const [x, y] = p.at(d);
      this.dot(x, y, 0, G.pin, 0.1, 0.5 * Math.max(0.3, 1 - d / p.len), node);
    }
  }
  send(path: Path, t0: number, speed: number, c: number, size: number, done?: () => void) {
    this.packets.push({ path, t0, dur: path.len / speed, c, size, done });
  }
  private trade(t: number, buy: boolean, speed = 60) {
    const pin = this.poolPins[Math.floor(this.rnd() * this.poolPins.length)];
    this.send(pin, t, speed, buy ? 1 : 3, buy ? 1 : 0.9, () => {
      if (this.phase !== "trade") return;
      this.level = Math.max(0, Math.min(1, this.level + (buy ? 0.09 : -0.03)));
      this.flash[1] = Math.max(this.flash[1], 0.6);
      // the news runs along the bus as far as the curve has filled
      const reach = this.level * this.aheadLen;
      if (buy && reach > 6)
        this.send(
          new Path([
            [this.aheadFrom, CY],
            [this.aheadFrom + reach, CY],
          ]),
          this.now,
          130,
          1,
          0.9,
        );
    });
  }
  update(t: number, dt: number) {
    this.now = t;
    if (this.phase === "launch" && t >= this.next) {
      this.next = Infinity;
      this.level = 0;
      // the launch transaction comes in, the step flashes and the token runs to its pool
      this.send(this.inLeft, t, 120, 2, 1.2, () => {
        this.flash[0] = 1;
        this.send(this.bus1, this.now, 95, 1, 1.7, () => {
          this.flash[1] = 1;
          this.phase = "trade";
          this.next = this.now + 0.2;
        });
      });
    }
    if (this.phase === "trade") {
      if (t >= this.next) {
        this.trade(t, this.rnd() < 0.72);
        this.next = t + (0.22 + this.rnd() * 0.3) / (1 + 2 * this.hover);
      }
      if (this.level >= 1) {
        this.phase = "done";
        this.doneAt = t;
        this.flash[2] = 1;
        this.ringAt = t;
        // the liquidity runs off to be locked in the pool for good
        this.outRight.forEach((p, i) => this.send(p, t + 0.15 + i * 0.08, 110, i === 1 ? 2 : 3, 1.2));
      }
    }
    if (this.phase === "done" && t > this.doneAt + 2.6) {
      this.phase = "launch";
      this.next = t + 0.7;
    }
    // after graduation the lit bus fades back for the next round
    if (this.phase === "launch" && this.level > 0) this.level = Math.max(0, this.level - dt / 0.6);
    this.flash = this.flash.map((f) => f * Math.exp(-dt * 2.2));
    // arrivals run after the list is settled, so the packets they send are kept
    const arrived: Packet[] = [];
    this.packets = this.packets.filter((p) => t < p.t0 + p.dur || (arrived.push(p), false));
    arrived.forEach((p) => p.done?.());
  }
  poke() {
    // a rush of buys while the token trades
    if (this.phase !== "trade") return;
    for (let i = 0; i < 5; i++) this.trade(this.now + i * 0.06, true, 85);
  }
}

function paint(g: CanvasRenderingContext2D, s: Road, cols: Cols, t: number) {
  const { w, h } = s;
  const e = s.hover;
  g.clearRect(0, 0, w, h);
  g.save();
  // light round each step, brighter when it flashes; the last one gold
  s.nodes.forEach(([x, y], i) => {
    const c = i === 2 ? cols[3] : i === 1 ? cols[1] : cols[0];
    const a = 0.1 * (1 + 0.6 * e) + 0.22 * s.flash[i] + (i === 1 ? 0.06 * s.level : 0);
    const gr = g.createRadialGradient(x, y, 0, x, y, 52);
    gr.addColorStop(0, alpha(c, a));
    gr.addColorStop(1, alpha(c, 0));
    g.fillStyle = gr;
    g.fillRect(x - 52, 0, 104, h);
  });
  if (e > 0.01) {
    const spot = g.createRadialGradient(s.px, s.py, 0, s.px, s.py, 60);
    spot.addColorStop(0, alpha(cols[0], 0.14 * e));
    spot.addColorStop(1, alpha(cols[0], 0));
    g.fillStyle = spot;
    g.fillRect(0, 0, w, h);
  }

  g.globalCompositeOperation = "lighter";
  const gain = 1 + 0.35 * e;
  const near = 2 * 36 * 36;
  for (const d of s.dots) {
    let a = d.base + d.amp * twinkle(d.r, t, d.g === G.dust ? 0.6 : 1);
    let c = d.c;
    let sz = 1.15;
    if (d.g === G.ahead && s.level > 0.01 && d.k <= s.level) {
      // the filled part of the curve, brightest at its front
      const front = Math.max(0, 1 - (s.level - d.k) * 14);
      a = 0.35 + 0.55 * twinkle(d.r, t, 1.3) + 0.6 * front;
      c = front > 0.5 ? 2 : 1;
      sz = 1.3;
    } else if (d.g === G.pin) a += 0.45 * s.flash[d.k];
    if (e > 0.01) a *= 1 + 1.5 * e * Math.exp(-((d.x - s.px) ** 2 + (d.y - s.py) ** 2) / near);
    if (a < 0.012) continue;
    g.fillStyle = cols[c];
    g.globalAlpha = Math.min(1, a * gain);
    g.fillRect(d.x - sz / 2, d.y - sz / 2, sz, sz);
  }
  // the graduation ring rolling out of the last step
  if (s.ringAt >= 0) {
    const age = s.now - s.ringAt;
    if (age < 1.5) {
      const [x, y] = s.nodes[2];
      g.fillStyle = cols[3];
      for (const lag of [0, 0.25]) {
        const k = age - lag;
        if (k < 0) continue;
        const rad = ICON / 2 + 4 + k * 42;
        const n = Math.round((rad * 2 * Math.PI) / 3);
        g.globalAlpha = Math.min(1, Math.max(0, 1 - k / 1.2) * (lag ? 0.5 : 0.9) * gain);
        for (let i = 0; i < n; i++) {
          const ang = (i / n) * Math.PI * 2;
          g.fillRect(x + Math.cos(ang) * rad - 0.6, y + Math.sin(ang) * rad - 0.6, 1.2, 1.2);
        }
      }
    }
  }
  // packets: a soft glow, a fading tail and a bright head
  for (const p of s.packets) {
    const f = (t - p.t0) / p.dur;
    if (f < 0 || f > 1) continue;
    const at = f * p.path.len;
    const [x, y] = p.path.at(at);
    g.fillStyle = cols[p.c];
    g.globalAlpha = 0.2 * gain;
    g.beginPath();
    g.arc(x, y, 3.4 * p.size, 0, Math.PI * 2);
    g.fill();
    for (let i = 1; i <= 7; i++) {
      const [tx, ty] = p.path.at(at - i * 2.2);
      const sz = 1.6 * p.size * (1 - i / 9);
      g.globalAlpha = Math.min(1, 0.8 * (1 - i / 8) * gain);
      g.fillRect(tx - sz / 2, ty - sz / 2, sz, sz);
    }
    g.fillStyle = cols[2];
    g.globalAlpha = Math.min(1, gain);
    const sz = 2 * p.size;
    g.fillRect(x - sz / 2, y - sz / 2, sz, sz);
  }
  g.restore();
}

/** The animated road behind the three steps. Put it first inside the steps' `relative` list. */
export function RoadScene({ className }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLiveCanvas<Road>(
    ref,
    () => {
      const c = themeColors();
      // pale lime at launch, lime in the pool, gold at graduation
      const cols: Cols = [c.grad1, c.grad2, c.white, c.gold, c.dust];
      return { make: (w, h) => new Road(w, h), paint: (g, s, t) => paint(g, s, cols, t) };
    },
    [],
    (cv) => cv.closest("section"),
  );
  return (
    <canvas
      ref={ref}
      aria-hidden
      style={{ top: -ABOVE }}
      className={cx(
        "pointer-events-none absolute inset-x-0 h-16 w-full [mask-image:linear-gradient(180deg,transparent,#000_24%,#000_72%,transparent)]",
        className,
      )}
    />
  );
}
