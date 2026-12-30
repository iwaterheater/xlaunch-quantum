import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { Button, cx } from "@/components/ui";
import { useT } from "@/lib/i18n";

// Pick the part of an image to keep before it is uploaded: drag to move, scroll or pinch to zoom.
// An avatar comes out 1:1 and 400 px wide, a banner 6:1 and 1800 px wide, as WebP (JPEG when the browser can't encode it).

const MAX_ZOOM = 5;
const PAD = 24;

interface Frame {
  sw: number; // stage
  sh: number;
  fx: number; // frame offset and size inside the stage
  fy: number;
  fw: number;
  fh: number;
  nw: number; // natural image size
  nh: number;
  min: number; // smallest scale that still covers the frame
}
interface View {
  s: number;
  x: number;
  y: number;
}

const clampView = (v: View, f: Frame): View => {
  const s = Math.min(Math.max(v.s, f.min), f.min * MAX_ZOOM);
  return { s, x: Math.min(0, Math.max(f.fw - f.nw * s, v.x)), y: Math.min(0, Math.max(f.fh - f.nh * s, v.y)) };
};
const zoomAt = (v: View, scale: number, px: number, py: number, f: Frame): View => {
  const k = Math.min(Math.max(scale, f.min), f.min * MAX_ZOOM) / v.s;
  return clampView({ s: v.s * k, x: px - (px - v.x) * k, y: py - (py - v.y) * k }, f);
};

const toBlob = (c: HTMLCanvasElement, type: string) => new Promise<Blob | null>((ok) => c.toBlob(ok, type, 0.9));

export function Cropper({ file, aspect, outWidth, onCancel, onApply }: { file: File; aspect: number; outWidth: number; onCancel: () => void; onApply: (f: File) => void }) {
  const t = useT();
  const url = useMemo(() => URL.createObjectURL(file), [file]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  const box = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState<Frame | null>(null);
  const [view, setView] = useState<View | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const start = useRef<{ view: View; pts: { x: number; y: number }[] } | null>(null);

  function layout() {
    const el = img.current;
    if (!el) return;
    const sw = Math.max(240, box.current?.clientWidth ?? 480);
    const maxH = Math.min(window.innerHeight * 0.55, 480);
    let fw = sw - PAD * 2;
    let fh = fw / aspect;
    if (fh > maxH - PAD * 2) {
      fh = maxH - PAD * 2;
      fw = fh * aspect;
    }
    const sh = aspect >= 2 ? Math.min(maxH, fh + 160) : fh + PAD * 2;
    const nw = el.naturalWidth,
      nh = el.naturalHeight;
    const min = Math.max(fw / nw, fh / nh);
    setFrame({ sw, sh, fx: (sw - fw) / 2, fy: (sh - fh) / 2, fw, fh, nw, nh, min });
    setView({ s: min, x: (fw - nw * min) / 2, y: (fh - nh * min) / 2 });
  }

  // wheel zoom needs a non-passive listener
  useEffect(() => {
    const el = stage.current;
    if (!el || !frame) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const px = e.clientX - r.left - frame.fx,
        py = e.clientY - r.top - frame.fy;
      setView((v) => v && zoomAt(v, v.s * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), px, py, frame));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [frame]);

  const snapshot = () => {
    start.current = view ? { view, pts: [...pointers.current.values()] } : null;
  };
  const down = (e: RPointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    snapshot();
  };
  const move = (e: RPointerEvent) => {
    if (!pointers.current.has(e.pointerId) || !frame || !start.current) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const s0 = start.current;
    const pts = [...pointers.current.values()];
    if (pts.length !== s0.pts.length) return;
    const mid = (p: { x: number; y: number }[]) => ({ x: p.reduce((a, q) => a + q.x, 0) / p.length, y: p.reduce((a, q) => a + q.y, 0) / p.length });
    const dist = (p: { x: number; y: number }[]) => (p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 1);
    const a = mid(s0.pts),
      b = mid(pts);
    const moved = { ...s0.view, x: s0.view.x + b.x - a.x, y: s0.view.y + b.y - a.y };
    if (pts.length < 2) return setView(clampView(moved, frame));
    const r = stage.current!.getBoundingClientRect();
    setView(zoomAt(moved, s0.view.s * (dist(pts) / dist(s0.pts)), b.x - r.left - frame.fx, b.y - r.top - frame.fy, frame));
  };
  const up = (e: RPointerEvent) => {
    pointers.current.delete(e.pointerId);
    snapshot();
  };

  const zoom = frame && view ? view.s / frame.min : 1;
  const setZoom = (z: number) => frame && setView((v) => v && zoomAt(v, frame.min * z, frame.fw / 2, frame.fh / 2, frame));

  async function apply() {
    const el = img.current;
    if (!el || !frame || !view) return;
    const w = Math.round(Math.min(outWidth, frame.fw / view.s));
    const h = Math.round(w / aspect);
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d")!;
    const draw = () => ctx.drawImage(el, -view.x / view.s, -view.y / view.s, frame.fw / view.s, frame.fh / view.s, 0, 0, w, h);
    draw();
    let blob = await toBlob(c, "image/webp");
    if (blob?.type !== "image/webp") {
      // JPEG has no alpha: paint a white ground first
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, w, h);
      draw();
      blob = await toBlob(c, "image/jpeg");
    }
    if (!blob) return;
    onApply(new File([blob], `crop.${blob.type === "image/webp" ? "webp" : "jpg"}`, { type: blob.type }));
  }

  const round = aspect === 1 ? "rounded-[22%]" : "rounded-[8px]";
  return (
    <div ref={box} className="flex flex-col gap-4">
      <div className="label text-[10px]">{t("Drag to move · scroll or pinch to zoom")}</div>
      <div
        ref={stage}
        className="relative cursor-grab touch-none overflow-hidden rounded-[12px] border border-line bg-lattice select-none active:cursor-grabbing"
        style={frame ? { width: frame.sw, height: frame.sh } : { width: "100%", height: 220 }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <img
          ref={img}
          src={url}
          alt=""
          onLoad={layout}
          draggable={false}
          className="pointer-events-none absolute top-0 left-0 max-w-none origin-top-left"
          style={frame && view ? { width: frame.nw, height: frame.nh, transform: `translate(${frame.fx + view.x}px, ${frame.fy + view.y}px) scale(${view.s})` } : { visibility: "hidden" }}
        />
        {frame && (
          <div
            className={cx("pointer-events-none absolute border border-accent", round)}
            style={{ left: frame.fx, top: frame.fy, width: frame.fw, height: frame.fh, boxShadow: "0 0 0 9999px color-mix(in oklab, var(--bg) 72%, transparent)" }}
          >
            <div className={cx("absolute inset-0 grid grid-cols-3 grid-rows-3 overflow-hidden", round)}>
              {Array.from({ length: 9 }, (_, i) => (
                <div key={i} className="border-[0.5px] border-accent/30" />
              ))}
            </div>
          </div>
        )}
      </div>
      <div className="flex items-center gap-3">
        <button type="button" aria-label={t("Zoom out")} onClick={() => setZoom(zoom / 1.25)} className="grid size-8 place-items-center rounded-full text-[18px] text-muted hover:bg-panel-2 hover:text-ink">
          −
        </button>
        <input
          type="range"
          aria-label={t("Zoom")}
          min={1}
          max={MAX_ZOOM}
          step={0.01}
          value={zoom}
          onChange={(e) => setZoom(Number(e.target.value))}
          className="h-1 flex-1 cursor-pointer accent-[var(--accent)]"
        />
        <button type="button" aria-label={t("Zoom in")} onClick={() => setZoom(zoom * 1.25)} className="grid size-8 place-items-center rounded-full text-[18px] text-muted hover:bg-panel-2 hover:text-ink">
          +
        </button>
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel}>
          {t("Cancel")}
        </Button>
        <Button size="sm" disabled={!view} onClick={apply}>
          {t("Apply")}
        </Button>
      </div>
    </div>
  );
}

/** PNG, JPEG, GIF or WebP, checked by the file's first bytes (a renamed file doesn't pass). */
export async function isImageFile(f: File) {
  if (!/^image\/(png|jpeg|gif|webp)$/.test(f.type)) return false;
  const b = new Uint8Array(await f.slice(0, 12).arrayBuffer());
  const s = (i: number, txt: string) => [...txt].every((c, k) => b[i + k] === c.charCodeAt(0));
  return (
    (b[0] === 0x89 && s(1, "PNG")) ||
    (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) ||
    s(0, "GIF8") ||
    (s(0, "RIFF") && s(8, "WEBP"))
  );
}
