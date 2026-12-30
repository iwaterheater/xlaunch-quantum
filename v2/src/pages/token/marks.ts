import type {
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesPrimitive,
  PrimitiveHoveredItem,
  SeriesAttachedParameter,
  SeriesType,
  Time,
  UTCTimestamp,
} from "lightweight-charts";
import { GMGN_LOGO } from "@/components/outside";

// The marks on the token chart: a trader is their avatar in a ring of the trade's colour with a small badge (an arrow
// for a buy or a sell, a megaphone for a call, a $ for a fee claim); a call made on another site is an avatar in a thin
// ring with that site's badge; the dev's trades are solid DEV discs; burns are small discs. Marks on the same candle
// stack away from it in a column, sells and calls above, buys below; a "+N" disc ends a column that would be too long.
// Hover grows a mark and rings it.

export type MarkLook = "avatar" | "dev" | "burn" | "more";
export interface ChartMark {
  /** Hover / click id; marks without one are not interactive. */
  id?: string;
  /** Time of the bar it sits on. */
  time: number;
  above: boolean;
  look: MarkLook;
  /** CSS hex colour of the ring, disc or badge. */
  tone: string;
  /** Initials when there is no avatar, or the disc's text. */
  tag: string;
  img?: string;
  badge?: "up" | "down" | "call" | "fee" | "pump" | "gmgn";
  /** A thin neutral ring instead of the tone's: the badge alone says what it is. */
  thin?: boolean;
  /** Pulses while fresh (a call in its first minutes). */
  live?: boolean;
}

export interface MarkColors {
  bg: string;
  ink: string;
  font: string;
}

interface Bar {
  high: number;
  low: number;
  close: number;
}

type Target = Parameters<IPrimitivePaneRenderer["draw"]>[0];

const BURN = "#f97316";

function rgba(hex: string, a: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/** What is written on a disc of this colour: dark on light ones. */
function on(hex: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return "#fff";
  const n = parseInt(m[1], 16);
  return 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 150 ? "#0a0b0a" : "#fff";
}

const MEGAPHONE = typeof Path2D !== "undefined" ? new Path2D("M3 10v4a1 1 0 0 0 1 1h2l5 4V5L6 9H4a1 1 0 0 0-1 1Z") : null;
const WAVES = typeof Path2D !== "undefined" ? new Path2D("M15 8.5a5 5 0 0 1 0 7M18 6a8.5 8.5 0 0 1 0 12") : null;

export class MarksPrimitive implements ISeriesPrimitive<Time> {
  private p: SeriesAttachedParameter<Time, SeriesType> | null = null;
  private marks: ChartMark[] = [];
  private bars = new Map<number, Bar>();
  private line = false;
  private colors: MarkColors = { bg: "#000000", ink: "#ffffff", font: "monospace" };
  private hover: string | null = null;
  private hits: { x: number; y: number; r: number; id: string }[] = [];
  private imgs = new Map<string, HTMLImageElement>();
  private raf = 0;

  private readonly view: IPrimitivePaneView = {
    zOrder: () => "top",
    renderer: () => ({
      draw: (target: Target) => target.useMediaCoordinateSpace(({ context, mediaSize }) => this.draw(context, mediaSize.width, mediaSize.height)),
    }),
  };

  attached(p: SeriesAttachedParameter<Time, SeriesType>) {
    this.p = p;
  }
  detached() {
    this.p = null;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }
  paneViews() {
    return [this.view];
  }

  set(marks: ChartMark[], bars: (Bar & { time: number })[], line: boolean, colors: MarkColors) {
    this.marks = marks;
    this.bars = new Map(bars.map((b) => [b.time, b]));
    this.line = line;
    this.colors = colors;
    this.p?.requestUpdate();
  }

  setHover(id: string | null) {
    if (id === this.hover) return;
    this.hover = id;
    this.p?.requestUpdate();
  }

  hitTest(x: number, y: number): PrimitiveHoveredItem | null {
    let best: { id: string; d: number } | null = null;
    for (const h of this.hits) {
      const d = Math.hypot(x - h.x, y - h.y);
      if (d <= h.r && (!best || d <= best.d)) best = { id: h.id, d };
    }
    return best ? { externalId: best.id, zOrder: "top", cursorStyle: "pointer", itemType: "marker", hitTestPriority: 2, distance: best.d } : null;
  }

  private image(url?: string): HTMLImageElement | null {
    if (!url) return null;
    let img = this.imgs.get(url);
    if (!img) {
      img = new Image();
      img.decoding = "async";
      // GMGN's pictures come from its own server, which need not know the page
      if (/^https:/.test(url)) img.referrerPolicy = "no-referrer";
      img.onload = () => this.p?.requestUpdate();
      img.src = url;
      this.imgs.set(url, img);
    }
    return img.complete && img.naturalWidth > 0 ? img : null;
  }

  /** Keeps redrawing while something on the chart moves (a hovered mark's rings, a fresh call's pulse). */
  private animate() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.p?.requestUpdate();
    });
  }

  private draw(c: CanvasRenderingContext2D, w: number, h: number) {
    const p = this.p;
    this.hits = [];
    if (!p || !this.marks.length) return;
    const ts = p.chart.timeScale();
    const now = performance.now();
    const { bg, font } = this.colors;
    const stack = new Map<string, number>();
    let moving = false;
    c.save();
    c.textAlign = "center";
    c.textBaseline = "middle";
    for (const m of this.marks) {
      const bar = this.bars.get(m.time);
      if (!bar) continue;
      const x = ts.timeToCoordinate(m.time as UTCTimestamp);
      if (x === null || x < -16 || x > w + 16) continue;
      const base = p.series.priceToCoordinate(this.line ? bar.close : m.above ? bar.high : bar.low);
      if (base === null) continue;
      const f = Math.min(Math.max(base, 16), h - 4);
      const key = `${m.time}:${m.above ? 1 : 0}`;
      const v = stack.get(key) ?? 0;
      const big = m.look !== "burn";
      stack.set(key, v + (big ? 1.9 : 1.25));
      const gap = (big ? 18 : 12) + v * 16;
      const y = m.above ? f - gap : f + gap;
      if (y < -16 || y > h + 16) continue;
      const hovered = !!m.id && m.id === this.hover;

      if (m.look === "avatar") {
        moving = this.avatar(c, m, x, y, 12, hovered, now) || moving;
        if (m.id) this.hits.push({ x, y, r: 16, id: m.id });
      } else if (m.look === "dev") {
        const r = hovered ? 13.5 : 12;
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fillStyle = m.tone;
        c.fill();
        c.lineWidth = 2;
        c.strokeStyle = bg;
        c.stroke();
        c.font = `800 8.5px ${font}`;
        c.fillStyle = on(m.tone);
        c.fillText("DEV", x, y + 0.5);
        if (m.id) this.hits.push({ x, y, r: 16, id: m.id });
      } else if (m.look === "more") {
        c.beginPath();
        c.arc(x, y, hovered ? 13.5 : 12, 0, Math.PI * 2);
        c.fillStyle = bg;
        c.fill();
        c.lineWidth = 1.5;
        c.strokeStyle = rgba(this.colors.ink, hovered ? 0.9 : 0.45);
        c.stroke();
        c.font = `700 9.5px ${font}`;
        c.fillStyle = this.colors.ink;
        c.fillText(m.tag, x, y + 0.5);
        if (m.id) this.hits.push({ x, y, r: 16, id: m.id });
      } else {
        c.beginPath();
        c.arc(x, y, 8.5, 0, Math.PI * 2);
        c.fillStyle = bg;
        c.fill();
        c.lineWidth = 1.5;
        c.strokeStyle = BURN;
        c.stroke();
        c.font = `10.5px ${font}`;
        c.fillStyle = this.colors.ink;
        c.fillText(m.tag, x, y + 0.5);
        if (m.id) this.hits.push({ x, y, r: 11, id: m.id });
      }
    }
    c.restore();
    if (moving) this.animate();
  }

  /** A trader's mark: their avatar in a ring of the trade's colour, with a badge. Returns true while it animates. */
  private avatar(c: CanvasRenderingContext2D, m: ChartMark, x: number, y: number, r0: number, hovered: boolean, now: number): boolean {
    const { bg, ink, font } = this.colors;
    const col = m.tone;
    const r = r0 * (hovered ? 1.18 : 1);
    let moving = false;
    c.save();
    if (m.live) {
      moving = true;
      const u = (now / 1400) % 1;
      c.beginPath();
      c.arc(x, y, r + 3 + u * 12, 0, Math.PI * 2);
      c.strokeStyle = rgba(col, (1 - u) * 0.75);
      c.lineWidth = 2.5;
      c.stroke();
    }
    if (hovered) {
      moving = true;
      for (let k = 0; k < 2; k++) {
        const u = (now / 900 + k / 2) % 1;
        c.beginPath();
        c.arc(x, y, r + 4 + u * 10, 0, Math.PI * 2);
        c.strokeStyle = rgba(col, (1 - u) * 0.55);
        c.lineWidth = 2;
        c.stroke();
      }
    }
    // the ring, with a soft glow of its colour; a thin one of the chart's ink for calls from elsewhere
    c.shadowColor = m.thin ? "rgba(0, 0, 0, 0.7)" : col;
    c.shadowBlur = hovered && !m.thin ? 18 : 8;
    c.shadowOffsetY = 1;
    c.beginPath();
    c.arc(x, y, r + (m.thin ? 2 : 2.5), 0, Math.PI * 2);
    c.fillStyle = m.thin ? (hovered ? col : rgba(ink, 0.55)) : col;
    c.fill();
    c.shadowBlur = 0;
    c.shadowOffsetY = 0;
    c.beginPath();
    c.arc(x, y, r + 1, 0, Math.PI * 2);
    c.fillStyle = bg;
    c.fill();
    // the picture, or the initials on a wash of the colour
    c.save();
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.clip();
    const img = this.image(m.img);
    if (img) c.drawImage(img, x - r, y - r, r * 2, r * 2);
    else {
      c.fillStyle = rgba(col, 0.32);
      c.fillRect(x - r, y - r, r * 2, r * 2);
      c.fillStyle = ink;
      c.font = `700 ${Math.round(r * 0.8)}px ${font}`;
      c.fillText(m.tag, x, y + 0.5);
    }
    c.restore();
    // the badge at the lower right
    const b = Math.max(5.5, r * 0.5);
    const bx = x + r * 0.78;
    const by = y + r * 0.72;
    if (m.badge === "pump") {
      this.pill(c, bx, by, b, col);
      c.restore();
      return moving;
    }
    c.beginPath();
    c.arc(bx, by, b + 1.5, 0, Math.PI * 2);
    c.fillStyle = bg;
    c.fill();
    c.beginPath();
    c.arc(bx, by, b, 0, Math.PI * 2);
    c.fillStyle = col;
    c.fill();
    const logo = m.badge === "gmgn" ? this.image(GMGN_LOGO) : null;
    if (logo) {
      const g = b + 0.8;
      c.beginPath();
      c.arc(bx, by, g, 0, Math.PI * 2);
      c.clip();
      c.drawImage(logo, bx - g, by - g, g * 2, g * 2);
      c.restore();
      return moving;
    }
    c.strokeStyle = c.fillStyle = on(col);
    c.lineWidth = 1.4;
    c.lineCap = "round";
    c.lineJoin = "round";
    if (m.badge === "call" && MEGAPHONE && WAVES) {
      const k = b / 12;
      c.save();
      c.translate(bx - k * 12, by - k * 12);
      c.scale(k, k);
      c.lineWidth = 2.6;
      c.fill(MEGAPHONE);
      c.stroke(WAVES);
      c.restore();
    } else if (m.badge === "fee" || m.badge === "gmgn") {
      c.font = `800 ${Math.round(b * 1.5)}px system-ui, sans-serif`;
      c.fillText(m.badge === "fee" ? "$" : "G", bx, by + b * 0.08);
    } else if (m.badge) {
      const n = b * 0.5;
      const s = m.badge === "up" ? 1 : -1;
      c.beginPath();
      c.moveTo(bx, by + s * n);
      c.lineTo(bx, by - s * n);
      c.moveTo(bx - n * 0.8, by - s * n * 0.15);
      c.lineTo(bx, by - s * n);
      c.lineTo(bx + n * 0.8, by - s * n * 0.15);
      c.stroke();
    }
    c.restore();
    return moving;
  }

  /** pump.fun's badge: a tilted pill, half in its green. */
  private pill(c: CanvasRenderingContext2D, x: number, y: number, b: number, col: string) {
    const w = b * 2.5;
    const h = b * 1.35;
    const shape = (grow: number) => {
      c.beginPath();
      c.roundRect(-w / 2 - grow, -h / 2 - grow, w + grow * 2, h + grow * 2, h / 2 + grow);
    };
    c.save();
    c.translate(x, y);
    c.rotate(-Math.PI / 4);
    shape(1.4);
    c.fillStyle = this.colors.bg;
    c.fill();
    shape(0);
    c.fillStyle = "#f8f9f8";
    c.fill();
    c.beginPath();
    c.rect(-w / 2, -h / 2, w / 2, h);
    c.clip();
    shape(0);
    c.fillStyle = col;
    c.fill();
    c.restore();
  }
}
