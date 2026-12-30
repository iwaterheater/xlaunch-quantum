import { useEffect } from "react";

/** Light that follows the pointer over glass and metal: every element marked data-sheen gets where the pointer is, in
 *  its own percent, as --gx and --gy (styles/index.css paints it). One listener for the page. */
export function useSheen() {
  useEffect(() => {
    if (!matchMedia("(hover: hover)").matches) return;
    let raf = 0;
    const on = (e: PointerEvent) => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const el = (e.target as Element | null)?.closest?.<HTMLElement>("[data-sheen]");
        if (!el) return;
        const r = el.getBoundingClientRect();
        el.style.setProperty("--gx", `${(((e.clientX - r.left) / r.width) * 100).toFixed(1)}%`);
        el.style.setProperty("--gy", `${(((e.clientY - r.top) / r.height) * 100).toFixed(1)}%`);
      });
    };
    addEventListener("pointermove", on, { passive: true });
    return () => {
      removeEventListener("pointermove", on);
      cancelAnimationFrame(raf);
    };
  }, []);
}
