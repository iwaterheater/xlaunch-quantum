import { useEffect, useState } from "react";
import { cx } from "@/components/ui";
import { httpUrl } from "./links";

// Profile banners: an uploaded image, or one of the color presets, stored as "preset:<n>".
// The keys stay the same so saved profiles keep working; the colors are the new palette.

export const BANNER_PRESETS: string[] = [
  "linear-gradient(120deg, var(--accent), var(--gold))",
  "linear-gradient(120deg, var(--panel-2), var(--bg-2))",
  "linear-gradient(120deg, var(--gold), var(--gold-soft))",
  "linear-gradient(120deg, var(--accent-2), var(--accent-soft))",
  "linear-gradient(120deg, var(--warn), var(--down))",
  "linear-gradient(120deg, var(--gold), var(--accent-2))",
];
/** Preset 1 is what an empty banner shows. */
export const DEFAULT_PRESET = 1;

export function presetOf(banner: string): number {
  const m = /^preset:(\d)$/.exec(banner);
  const n = m ? Number(m[1]) : DEFAULT_PRESET;
  return n < BANNER_PRESETS.length ? n : DEFAULT_PRESET;
}

export function Banner({ banner, className }: { banner: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [banner]);
  const img = httpUrl(banner);
  return (
    <div className={cx("relative overflow-hidden bg-panel-2", className)}>
      {img && !failed ? (
        <img src={img} alt="" onError={() => setFailed(true)} className="absolute inset-0 size-full object-cover" />
      ) : (
        <>
          <div className="absolute inset-0" style={{ background: BANNER_PRESETS[presetOf(banner)] }} />
          <div className="bg-lattice absolute inset-0 opacity-80 mix-blend-overlay" />
          {/* a faint lattice drawn over the color, like a plate under the glass */}
          <svg className="absolute inset-0 size-full opacity-[0.18]" aria-hidden>
            <defs>
              <pattern id="banner-lattice" width="44" height="44" patternUnits="userSpaceOnUse" patternTransform="rotate(30)">
                <path d="M0 0H44M0 0V44" fill="none" stroke="var(--ink)" strokeWidth="0.6" />
                <circle cx="0" cy="0" r="1.6" fill="var(--ink)" />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#banner-lattice)" />
          </svg>
        </>
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-panel/60 to-transparent" />
    </div>
  );
}
