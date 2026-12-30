import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import { useNavigate } from "react-router";
import { addrHash } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { cssVar } from "@/lib/theme";
import type { Token } from "@/lib/types";
import { thumb } from "@/lib/api";
import { PqcEngine, type BlockState, type RGB } from "./pqc/engine";
import { paintFace } from "./pqc/face";
import type { Sign } from "./pqc/sign";
import { cleanSymbol, TokenTip } from "./token";

// Hero: the launch computer in real 3D (WebGL2, see ./pqc). Its processor is the launch pad: the XLaunch rocket hovers
// over it in a glass case, and its side says in turns what the page gives it (`signs`). Traces fan out to the components
// on the board, and every component stands for a token.
// - A live trade is a signal: it runs from its token's component into the processor and the rocket answers: a buy
//   fires its engines and it climbs, a sell flashes it red and it sinks a little. Meanwhile the component's own top shows
//   the token's logo and what was done.
// - Point at the rocket and it lights up, fading back when the pointer leaves.
// - Hover a component to see its token, click to open it. Free components invite a launch.

/** What the page can ask of the computer: show a trade. */
export interface PqcHandle {
  pulse: (token: string, buy: boolean, strength?: number) => void;
}

export interface PqcCallout {
  id: string;
  /**
   * "rocket" pins it to the rocket, set beside the glass case; "chip" to the marking on the processor's lid, set beside
   * the processor; "top" to the biggest token's component, set on the side away from the processor.
   */
  at: "top" | "rocket" | "chip";
  /** Gap from the computer or the component, and how far below (+) or above (-) its anchor it sits. */
  offset: [number, number];
  children: ReactNode;
}

/** A screen rectangle, CSS px within the canvas: left, top, right, bottom. */
type Rect = [number, number, number, number];
type P = [number, number];
const hits = (a: Rect, b: Rect) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

/** The convex hull of some screen points, pushed out by a margin. */
function outline(pts: P[], margin: number): P[] {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const turn = (o: P, a: P, b: P) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: P[]) => {
    const h: P[] = [];
    for (const q of list) {
      while (h.length >= 2 && turn(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop();
      h.push(q);
    }
    h.pop();
    return h;
  };
  const hull = [...half(p), ...half(p.slice().reverse())];
  const cx = hull.reduce((a, q) => a + q[0], 0) / hull.length;
  const cy = hull.reduce((a, q) => a + q[1], 0) / hull.length;
  return hull.map(([x, y]) => {
    const d = Math.hypot(x - cx, y - cy) || 1;
    return [x + ((x - cx) / d) * margin, y + ((y - cy) / d) * margin];
  });
}
const inside = (poly: P[], [x, y]: P) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
/** Whether a rectangle overlaps a convex outline (checked on a grid of points, and the outline's corners). */
const overlaps = (poly: P[], r: Rect) => {
  for (let i = 0; i <= 4; i++) for (let j = 0; j <= 2; j++) if (inside(poly, [r[0] + ((r[2] - r[0]) * i) / 4, r[1] + ((r[3] - r[1]) * j) / 2])) return true;
  return poly.some(([x, y]) => x > r[0] && x < r[2] && y > r[1] && y < r[3]);
};
/** How far an outline reaches left and right across a band of screen rows. */
const span = (poly: P[], y0: number, y1: number): [number, number] => {
  let lo = Infinity;
  let hi = -Infinity;
  for (const y of [y0, (y0 + y1) / 2, y1])
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i];
      const [xj, yj] = poly[j];
      if (yi > y !== yj > y) {
        const x = ((xj - xi) * (y - yi)) / (yj - yi) + xi;
        lo = Math.min(lo, x);
        hi = Math.max(hi, x);
      }
    }
  return [lo, hi];
};

/** The corners of the computer on the screen: of its glass case, and of the processor under it. */
function solid(e: PqcEngine): [P[], P[]] {
  const S = e.scene;
  const corners = (b: (typeof S.boxes)[number], up: number) =>
    [-1, 1]
      .flatMap((sx) => [-1, 1].map((sz) => [0, 1, 2].map((k) => b.c[k] + up * b.y[k] + sx * b.x[k] + sz * b.z[k]) as [number, number, number]))
      .map((p) => e.pointAt(p))
      .filter((p): p is P => !!p);
  const [, foot, body] = S.boxes;
  return [
    [...corners(S.glass[0], 1), ...corners(S.glass[0], -1)],
    [...corners(foot, -1), ...corners(body, 1)],
  ];
}

const SPARE = 2; // always leave a component free to show what a launch would take

const FONT = "'Inter Variable', sans-serif";

const hex = (s: string): RGB => {
  const n = parseInt(/^#?([0-9a-f]{6})$/i.exec(s.trim())?.[1] ?? "0a0a0a", 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

export function PqcComputer({
  tokens,
  callouts = [],
  className,
  ref,
  words,
  signs,
  onFail,
  keepOut,
  panel,
}: {
  tokens: Token[];
  callouts?: PqcCallout[];
  /** What page content covers the canvas (client rects), which the callouts must stay clear of. */
  keepOut?: () => DOMRect[];
  /** The block of the page that may lie over the near end of the processor's side: its words start past it. */
  panel?: () => DOMRect | undefined;
  className?: string;
  ref?: Ref<PqcHandle>;
  /** The words of a trade on a component's top, already translated. */
  words: { buy: string; sell: string };
  /** What the processor's side says, in turns. */
  signs: Sign[];
  /** Called when WebGL2 is missing or the context is lost, so the page can show something else. */
  onFail?: () => void;
}) {
  const nav = useNavigate();
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const engine = useRef<PqcEngine | null>(null);
  const tip = useRef<HTMLDivElement>(null);
  const labels = useRef<(HTMLDivElement | null)[]>([]);
  const lines = useRef<(SVGLineElement | null)[]>([]);
  const marks = useRef<(SVGRectElement | null)[]>([]);
  /** The logos of the tokens on the board, loaded once each, and the canvas the chips' pictures are painted on. */
  const logos = useRef(new Map<string, HTMLImageElement>());
  /** When each token was last seen trading, by address. */
  const traded = useRef(new Map<string, number>());
  const paper = useRef<HTMLCanvasElement | null>(null);
  // the order components are handed out in (nearest the processor first), set once the engine exists
  const order = useRef<number[]>([]);
  const cells = useRef<(Token | null)[]>([]);
  const states = useRef<{ list: BlockState[]; top: number }>({ list: [], top: -1 });
  const live = useRef({ callouts, onFail, keepOut, panel, signs, started: 0 });
  live.current.callouts = callouts;
  live.current.signs = signs;
  live.current.onFail = onFail;
  live.current.keepOut = keepOut;
  live.current.panel = panel;
  const [hover, setHover] = useState<{ i: number; tk: Token | null } | null>(null);
  const hoverRef = useRef(-1);

  /** A token's logo, asked for once; it may still be on its way. */
  const logoOf = (tk: Token) => {
    if (!tk.image) return null;
    const src = thumb(tk.image, 200);
    let im = logos.current.get(src);
    if (!im) {
      im = new Image();
      im.crossOrigin = "anonymous"; // a picture from elsewhere that does not allow this could not go on the chip
      im.decoding = "async";
      im.src = src;
      logos.current.set(src, im);
    }
    return im;
  };

  // Which token sits on which component: whoever is there keeps its place, the others take the free ones, nearest the
  // processor first. When there are more tokens than components, those seen trading come first.
  const assign = () => {
    const ord = order.current;
    const n = ord.length;
    if (!n) return;
    const last = (tk: Token) => traded.current.get(tk.address.toLowerCase()) ?? 0;
    const list = tokens
      .slice()
      .sort((a, b) => last(b) - last(a))
      .slice(0, Math.max(0, n - SPARE));
    const left = new Map(list.map((tk) => [tk.address, tk]));
    const next: (Token | null)[] = Array(n).fill(null);
    cells.current.forEach((tk, i) => {
      const same = tk && left.get(tk.address);
      if (!same) return;
      next[i] = same;
      left.delete(same.address);
    });
    const free = ord.filter((i) => !next[i]);
    [...left.values()].forEach((tk, k) => (next[free[k]] = tk));
    list.forEach(logoOf);
    place(next);
  };
  const place = (next: (Token | null)[]) => {
    cells.current.forEach((tk, i) => tk && tk.address !== next[i]?.address && engine.current?.clearFace(i));
    cells.current = next;
    const rank = new Map(tokens.map((tk, k) => [tk.address, k]));
    states.current = {
      list: next.map((tk) => ({ kind: tk ? (tk.graduated ? 2 : 1) : 0, rank: tk ? (rank.get(tk.address) ?? 99) : 99 })),
      top: next.findIndex((tk) => tk && tk.address === tokens[0]?.address),
    };
    engine.current?.setBlocks(states.current.list, states.current.top);
  };

  /** Whether a component's top is in plain view: on the canvas, beside the computer, not under the page's words. */
  const plain = (i: number) => {
    const e = engine.current;
    const box = wrap.current;
    const top = e?.topOf(i) ?? [];
    if (!e || !box || !top.length) return false;
    const [W, H] = [box.clientWidth, box.clientHeight];
    const wide = W >= 860;
    const mid: P = [top.reduce((a, p) => a + p[0], 0) / 4, top.reduce((a, p) => a + p[1], 0) / 4];
    // on a wide screen the left side is dark behind the words, and the foot of the canvas always fades
    if (mid[0] < W * (wide ? 0.42 : 0.04) || mid[0] > W * 0.98 || mid[1] < (wide ? 84 : 12) || mid[1] > H - 64) return false;
    const o = box.getBoundingClientRect();
    const pc = solid(e).map((p) => outline(p, 0));
    const words = [...(live.current.keepOut?.() ?? []), ...labels.current.filter((el) => el?.style.opacity === "1").map((el) => el!.getBoundingClientRect())];
    const over = words.map((q): Rect => [q.left - o.left, q.top - o.top, q.right - o.left, q.bottom - o.top]);
    const hidden = ([x, y]: P) => pc.some((p) => inside(p, [x, y])) || x < 0 || x > W || over.some((r) => x > r[0] && x < r[2] && y > r[1] && y < r[3]);
    return !hidden(mid) && top.filter(hidden).length < 2;
  };

  /** The component a trade is shown on: the token's own, or, if that one is out of sight, the one in plain view that has
   *  been dark the longest. The two change places, which nobody sees: only a lit component shows whose it is. */
  const seat = (key: string) => {
    const own = cells.current.findIndex((tk) => tk?.address.toLowerCase() === key);
    if (own >= 0 && plain(own)) return own;
    const tk = own >= 0 ? cells.current[own] : tokens.find((x) => x.address.toLowerCase() === key);
    if (!tk) return own;
    const shown = (i: number) => traded.current.get(cells.current[i]?.address.toLowerCase() ?? "") ?? 0;
    const to = order.current.filter((i) => i !== hoverRef.current && plain(i)).sort((a, b) => shown(a) - shown(b))[0];
    if (to == null || performance.now() - shown(to) < 4000) return own;
    const next = cells.current.slice();
    if (own >= 0) next[own] = next[to];
    next[to] = tk;
    place(next);
    return to;
  };
  const assignRef = useRef(assign);
  assignRef.current = assign;
  useEffect(() => assignRef.current(), [tokens]);
  useEffect(() => engine.current?.setSigns(signs, FONT), [signs]);

  useImperativeHandle(ref, () => ({
    pulse(token, buy, strength = 1) {
      const e = engine.current;
      if (!e) return;
      const key = token.toLowerCase();
      const i = seat(key);
      traded.current.set(key, performance.now());
      // a token that is not on the board sends its signal in along one of the bare traces
      e.trade(i, buy, strength, addrHash(key));
      const tk = cells.current[i];
      if (!tk) return;
      // and the token's own chip shows its logo and the trade
      const cv = (paper.current ??= document.createElement("canvas"));
      cv.width = cv.height = e.facePx;
      const im = logoOf(tk);
      const show = (again: boolean) => {
        const logo = im?.complete && im.naturalWidth ? im : null;
        paintFace(cv, { logo, address: tk.address, word: buy ? words.buy : words.sell, symbol: cleanSymbol(tk.symbol), buy, font: FONT });
        e.setFace(i, cv, buy, again);
        return !!logo;
      };
      if (!show(false) && im && !im.complete) im.addEventListener("load", () => engine.current === e && cells.current[i] === tk && show(true), { once: true });
    },
  }));

  useEffect(() => {
    const cv = canvas.current!;
    const box = wrap.current!;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let e: PqcEngine;
    try {
      e = new PqcEngine(cv, { reduced });
    } catch (err) {
      console.warn("pqc: falling back", err);
      live.current.onFail?.();
      return;
    }
    engine.current = e;
    if (import.meta.env.DEV) (window as unknown as { __pqc: PqcEngine }).__pqc = e;
    e.onLost = () => live.current.onFail?.();
    e.setBackground(hex(cssVar("--bg")));
    e.setDecal(FONT);
    e.setSigns(live.current.signs, FONT);
    document.fonts
      .load("700 64px 'Inter Variable'")
      .then(() => {
        if (engine.current !== e) return;
        e.setDecal(FONT);
        e.sign.refresh();
      })
      .catch(() => {});

    // size: device pixels, within a budget, lowered if frames run slow
    let budget = 3.4e6;
    const fit = () => {
      const w = box.clientWidth;
      const h = box.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(budget / (w * h)));
      e.resize(w, h, Math.max(0.6, dpr));
      // the framing changed: hand the tokens to the components that are now in view
      const ord = e.rankBlocks();
      if (ord.join() !== order.current.join()) {
        order.current = ord;
        assignRef.current();
      }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);

    let visible = true;
    const io = new IntersectionObserver(([en]) => {
      visible = en.isIntersecting;
      if (visible) kick();
    });
    io.observe(box);
    const onVis = () => kick();
    document.addEventListener("visibilitychange", onVis);

    let raf = 0;
    let slow = 0;
    let frames = 0;
    let lastT = 0;
    live.current.started = performance.now();
    const loop = (now: number) => {
      raf = 0;
      if (!visible || document.hidden || e.failed) return;
      if (lastT) {
        const ft = now - lastT;
        frames++;
        slow += ft > 30 ? 1 : 0;
        if (frames >= 90) {
          if (slow > 45 && budget > 9e5) {
            budget *= 0.7;
            fit();
          }
          frames = slow = 0;
        }
      }
      lastT = now;
      e.frame(now);
      overlay(now);
      raf = requestAnimationFrame(loop);
    };
    const kick = () => {
      if (!raf && visible && !document.hidden) {
        lastT = 0;
        raf = requestAnimationFrame(loop);
      }
    };

    const S = e.scene;
    // the rocket's nose, and the marking on the processor's lid
    const nose: [number, number, number] = [S.rocket.c[0], S.rocket.c[1] + S.rocket.r * 0.62, S.rocket.c[2]];
    const plate: [number, number, number] = [-2.6, S.shellBox.base, 2.6];
    /** Which spot each callout took and how far it was moved to miss the chips, kept while nothing about it changes. */
    const taken: ({ for: string; spot: number; dy: number } | null)[] = [];
    // overlays follow the scene every frame
    const overlay = (now: number) => {
      const W = box.clientWidth;
      const since = now - live.current.started;
      // each callout goes to the first spot round its anchor that is on the canvas and clear of the computer,
      // the page content over the canvas and the callouts placed before it
      const H = box.clientHeight;
      const pc = outline(solid(e).flat(), 10);
      const o = box.getBoundingClientRect();
      const over = live.current.panel?.();
      let covered = 0;
      for (let u = 0; over && u <= 0.5; u += 0.02) {
        const p = e.pointAt(e.sign.spot(u, 0.86));
        if (p && p[0] > over.left - o.left && p[0] < over.right - o.left && p[1] > over.top - o.top && p[1] < over.bottom - o.top) covered = u;
      }
      e.sign.clear(covered);
      const busy: Rect[] = (live.current.keepOut?.() ?? []).map((q): Rect => [q.left - o.left - 8, q.top - o.top - 8, q.right - o.left + 8, q.bottom - o.top + 8]);
      live.current.callouts.forEach((c, k) => {
        const el = labels.current[k];
        const ln = lines.current[k];
        const mk = marks.current[k];
        if (!el || !ln || !mk) return;
        const at = c.at === "top" ? e.blockAt(states.current.top) : e.pointAt(c.at === "rocket" ? nose : plate);
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        const [gap, dy0] = c.offset;
        // a point inside the computer is labelled from beside it, a component from right next to it
        const spots = (dy: number): P[] => {
          if (!at) return [];
          const ay = at[1] + dy;
          const [l, rr] = c.at !== "top" ? span(pc, ay, ay + h) : [at[0], at[0]];
          return [
            [rr + gap, ay],
            [l - gap - w, ay],
            [at[0] - w / 2, at[1] - gap - h],
            [at[0] - w / 2, at[1] + gap],
          ];
        };
        const free = (q: P) => {
          const r: Rect = [q[0], q[1], q[0] + w, q[1] + h];
          return q[0] >= 8 && q[1] >= 8 && q[0] + w <= W - 8 && q[1] + h <= H - 8 && !overlaps(pc, r) && !busy.some((z) => hits(z, r));
        };
        const ready = since > 3000 + k * 350 && W >= 860;
        const what = [W, H, w, h].join();
        const had = taken[k];
        let spot = had?.for === what ? spots(had.dy)[had.spot] : undefined;
        if (!spot || !free(spot)) {
          spot = undefined;
          if (ready) {
            // clear of the chips' tops too, if moving it up or down a little does it
            const tops = S.blocks.map((_, i) => e.topOf(i)).filter((p) => p.length);
            const chips = (q: P) => tops.some((p) => overlaps(p, [q[0] - 4, q[1] - 4, q[0] + w + 4, q[1] + h + 4]));
            for (const strict of [true, false])
              for (const d of strict ? [0, -20, 20, -40, 40, -60, 60, -80, 80] : [0]) {
                const i: number = spot ? -1 : spots(dy0 + d).findIndex((q) => free(q) && !(strict && chips(q)));
                if (i < 0) continue;
                spot = spots(dy0 + d)[i];
                taken[k] = { for: what, spot: i, dy: dy0 + d };
              }
          }
        }
        const show = at && spot && ready;
        el.style.opacity = show ? "1" : "0";
        ln.style.opacity = mk.style.opacity = show ? "1" : "0";
        if (!at || !spot) return;
        const [x, y] = spot;
        busy.push([x - 8, y - 8, x + w + 8, y + h + 8]);
        const r = { w, h };
        el.style.transform = `translate(${x}px, ${y}px)`;
        const px = Math.min(Math.max(at[0], x), x + r.w);
        const py = Math.min(Math.max(at[1], y), y + r.h);
        ln.setAttribute("x1", String(at[0]));
        ln.setAttribute("y1", String(at[1]));
        ln.setAttribute("x2", String(px));
        ln.setAttribute("y2", String(py));
        mk.setAttribute("x", String(at[0] - 3));
        mk.setAttribute("y", String(at[1] - 3));
      });
      const h = hoverRef.current;
      const t = tip.current;
      if (t && h >= 0) {
        const at = e.blockAt(h);
        if (at) {
          const tw = t.offsetWidth;
          const th = t.offsetHeight;
          let x = at[0] + 22;
          let y = at[1] - th - 22;
          if (x + tw > W - 8) x = at[0] - tw - 22;
          if (y < 8) y = at[1] + 22;
          t.style.transform = `translate(${x}px, ${y}px)`;
        }
      }
    };
    kick();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      e.dispose();
      engine.current = null;
    };
  }, []);

  const point = (ev: React.PointerEvent, inside: boolean) => {
    const e = engine.current;
    if (!e) return;
    const r = wrap.current!.getBoundingClientRect();
    const x = ev.clientX - r.left;
    const y = ev.clientY - r.top;
    e.setPointer(x, y, inside);
    const i = inside ? e.pick(x, y) : -1;
    if (i !== hoverRef.current) {
      hoverRef.current = i;
      e.setHover(i);
      setHover(i >= 0 ? { i, tk: cells.current[i] ?? null } : null);
    }
  };

  return (
    <div
      ref={wrap}
      className={className}
      onPointerMove={(ev) => point(ev, true)}
      onPointerDown={(ev) => point(ev, true)}
      onPointerLeave={(ev) => point(ev, false)}
      onClick={() => hover && nav(hover.tk ? `/token/${hover.tk.address}` : "/create")}
      style={{ cursor: hover ? "pointer" : "crosshair", touchAction: "pan-y" }}
    >
      <canvas ref={canvas} className="absolute inset-0 size-full" aria-hidden />
      <svg className="pointer-events-none absolute inset-0 size-full overflow-visible" aria-hidden>
        {callouts.map((c, k) => (
          <g key={c.id}>
            <line
              ref={(el) => {
                lines.current[k] = el;
              }}
              className="stroke-ink/45 opacity-0 transition-opacity duration-700"
              strokeWidth={1}
            />
            <rect
              ref={(el) => {
                marks.current[k] = el;
              }}
              width={6}
              height={6}
              className="fill-accent opacity-0 transition-opacity duration-700"
            />
          </g>
        ))}
      </svg>
      {callouts.map((c, k) => (
        <div
          key={c.id}
          ref={(el) => {
            labels.current[k] = el;
          }}
          className="pointer-events-none absolute top-0 left-0 opacity-0 transition-opacity duration-700 max-[859px]:hidden"
        >
          {c.children}
        </div>
      ))}
      <div ref={tip} className={"pointer-events-none absolute top-0 left-0 z-10 " + (hover ? "" : "hidden")}>
        {hover && (hover.tk ? <TokenTip tk={hover.tk} /> : <EmptyTip />)}
      </div>
    </div>
  );
}

/** The tip of a free component. */
function EmptyTip() {
  const t = useT();
  return (
    <div className="panel frame min-w-[180px] px-3.5 py-2.5">
      <div className="text-[14px] font-semibold">{t("A free slot")}</div>
      <div className="mt-0.5 text-[12px] text-muted">{t("Launch a token to claim it")}</div>
      <div className="label mt-2 text-[9.5px] text-accent">{t("Launch a token")} →</div>
    </div>
  );
}
