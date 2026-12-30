import { useState } from "react";
import { BRAND } from "@/config/brand";
import { Button, Modal } from "@/components/ui";
import { useT, type T } from "@/lib/i18n";
import { cleanSymbol } from "@/components/token";
import type { TokenFull } from "./types";

// Sharing a token, a position or a call: a link, a ready-made post for X, and the system share sheet.

export const tokenUrl = (address: string) => `${location.origin}/token/${address.toLowerCase()}`;

export function ShareDialog({ open, onClose, title, text, url }: { open: boolean; onClose: () => void; title: string; text: string; url: string }) {
  const t = useT();
  const [copied, setCopied] = useState<"" | "link" | "text">("");
  const copy = (what: "link" | "text") => {
    navigator.clipboard?.writeText(what === "link" ? url : `${text} ${url}`);
    setCopied(what);
    setTimeout(() => setCopied(""), 1400);
  };
  const intent = `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
  const canShare = typeof navigator !== "undefined" && "share" in navigator;
  return (
    <Modal open={open} onClose={onClose} title={title} width={460}>
      <div className="bg-lattice rounded-[12px] border border-line p-4">
        <p className="text-[14.5px] leading-snug">{text}</p>
        <p className="hex mt-2 truncate">{url.replace(/^https?:\/\//, "")}</p>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <Button variant="outline" onClick={() => copy("link")}>
          {copied === "link" ? t("Copied ✓") : t("Copy link")}
        </Button>
        <Button variant="outline" onClick={() => copy("text")}>
          {copied === "text" ? t("Copied ✓") : t("Copy post")}
        </Button>
        <a
          href={intent}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-9 items-center justify-center gap-2 rounded-full bg-ink text-[13.5px] font-semibold text-bg transition hover:opacity-90"
        >
          {t("Post on X")} ↗
        </a>
        <Button
          variant="primary"
          disabled={!canShare}
          onClick={() => navigator.share?.({ title, text, url }).catch(() => {})}
        >
          {t("Share…")}
        </Button>
      </div>
    </Modal>
  );
}

export function tokenShareText(t: T, tk: TokenFull, money: (eth: number) => string) {
  const ch = tk.change24h ?? 0;
  return t("{sym} {ch}% in 24h, {mcap} market cap on {brand}", {
    sym: "$" + cleanSymbol(tk.symbol),
    ch: `${ch >= 0 ? "+" : ""}${ch.toFixed(1)}`,
    mcap: money(tk.mcap),
    brand: BRAND,
  });
}
export function pnlShareText(t: T, symbol: string, pnlPct: number) {
  const p = `${pnlPct >= 0 ? "+" : ""}${pnlPct.toFixed(1)}%`;
  return pnlPct >= 0
    ? t("Up {p} on {sym} on {brand}", { p, sym: "$" + cleanSymbol(symbol), brand: BRAND })
    : t("Down {p} on {sym} on {brand}", { p, sym: "$" + cleanSymbol(symbol), brand: BRAND });
}
export function callShareText(t: T, symbol: string, text: string, mcap: string) {
  return t("\"{text}\" Called {sym} at {mcap} on {brand}", { text, sym: "$" + cleanSymbol(symbol), mcap, brand: BRAND });
}
