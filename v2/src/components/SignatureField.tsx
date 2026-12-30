import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { cssVar } from "@/lib/theme";
import { FieldEngine, type FieldTone } from "./pqc/field";
import { SignatureStrip } from "./quantum";
import { cx } from "./ui";

/** A theme colour as the linear light the shaders work in. */
function linear(name: string): [number, number, number] {
  const g = document.createElement("canvas").getContext("2d")!;
  g.fillStyle = cssVar(name);
  const n = parseInt(g.fillStyle.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => (x / 255) ** 2.2) as [number, number, number];
}

/**
 * A signature as a 3D field, one bar for each of its bytes (components/pqc/field.ts); point at a bar to read its byte.
 * Lime while it fits its text, red when it doesn't, flat when there is none. Without WebGL2 it falls back to the strip.
 */
export function SignatureField({ bytes, tone, scanning, from, className }: { bytes: Uint8Array | null; tone: FieldTone; scanning?: boolean; from?: number; className?: string }) {
  const t = useT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const engine = useRef<FieldEngine | null>(null);
  const state = useRef({ bytes, tone, scanning: !!scanning, from: from ?? 0 });
  state.current = { bytes, tone, scanning: !!scanning, from: from ?? 0 };
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const cv = canvas.current!;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let e: FieldEngine;
    try {
      e = new FieldEngine(cv, { deep: linear("--grad-3"), lime: linear("--accent"), light: linear("--accent-2"), red: linear("--down") }, still);
    } catch {
      setFailed(true);
      return;
    }
    engine.current = e;
    let raf = 0;
    let seen = true;
    const size = () => e.resize(cv.clientWidth, cv.clientHeight, Math.min(devicePixelRatio || 1, 2));
    const loop = (now: number) => {
      const s = state.current;
      e.set(s.bytes, s.tone, s.scanning, s.from);
      e.frame(now / 1000);
      const at = e.picked();
      const el = tip.current;
      if (el) {
        el.style.opacity = at >= 0 ? "1" : "0";
        const v = at >= 0 ? s.bytes?.[at] : undefined;
        if (v !== undefined) el.dataset.v = `${at + 1} · ${v.toString(16).padStart(2, "0")}`;
      }
      raf = seen && !document.hidden ? requestAnimationFrame(loop) : 0;
    };
    const wake = () => {
      if (!raf && seen && !document.hidden) raf = requestAnimationFrame(loop);
    };
    size();
    wake();
    const ro = new ResizeObserver(size);
    ro.observe(cv);
    const io = new IntersectionObserver(([x]) => {
      seen = x.isIntersecting;
      wake();
    });
    io.observe(cv);
    document.addEventListener("visibilitychange", wake);
    const lost = (ev: Event) => ev.preventDefault();
    const back = () => {
      e.build();
      wake();
    };
    cv.addEventListener("webglcontextlost", lost);
    cv.addEventListener("webglcontextrestored", back);
    // the field lies behind the words, so it listens to the whole block it stands in
    const box = cv.closest("section") ?? cv.parentElement!;
    const move = (ev: PointerEvent) => {
      if (ev.pointerType !== "mouse") return;
      const r = cv.getBoundingClientRect();
      e.point({ x: ev.clientX - r.left, y: ev.clientY - r.top });
      if (tip.current) tip.current.style.transform = `translate(${ev.clientX - r.left + 14}px, ${ev.clientY - r.top + 16}px)`;
    };
    const leave = () => e.point(null);
    box.addEventListener("pointermove", move);
    box.addEventListener("pointerleave", leave);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", wake);
      cv.removeEventListener("webglcontextlost", lost);
      cv.removeEventListener("webglcontextrestored", back);
      box.removeEventListener("pointermove", move);
      box.removeEventListener("pointerleave", leave);
      engine.current = null;
      e.dispose();
    };
  }, []);

  if (failed)
    return (
      <div className={cx("grid place-items-center", className)}>
        <SignatureStrip bytes={bytes} rows={24} bad={tone === "bad"} className="h-2/3 opacity-70" />
      </div>
    );
  return (
    <div className={className}>
      <canvas ref={canvas} aria-hidden className="block size-full" />
      <div
        ref={tip}
        aria-hidden
        data-v=""
        className="num pointer-events-none absolute top-0 left-0 z-20 rounded-[8px] border border-line-2 bg-glass px-2 py-1 text-[11px] whitespace-nowrap text-ink opacity-0 backdrop-blur-md transition-opacity after:content-[attr(data-v)]"
      >
        {t("byte")}{" "}
      </div>
    </div>
  );
}
