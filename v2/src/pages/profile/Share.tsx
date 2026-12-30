import { useState, type ReactNode } from "react";
import { Button, Modal } from "@/components/ui";
import { XLogo } from "@/components/XLogo";
import { useT } from "@/lib/i18n";

// Sharing a profile or a call: a preview, the link to copy, a post on X, and the system share sheet
// where there is one.

export function ShareModal({
  open,
  onClose,
  title,
  url,
  text,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  url: string;
  text: string;
  children?: ReactNode;
}) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const intent = `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  return (
    <Modal open={open} onClose={onClose} title={title} width={480}>
      {children && <div className="mb-4">{children}</div>}
      <div className="flex items-center gap-2 rounded-[10px] border border-line bg-panel-2 py-1 pr-1 pl-3">
        <span className="hex min-w-0 flex-1 truncate text-[12px] text-ink">{url}</span>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            navigator.clipboard?.writeText(url);
            setCopied(true);
            setTimeout(() => setCopied(false), 1400);
          }}
        >
          {copied ? t("Copied") : t("Copy link")}
        </Button>
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <a href={intent} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center justify-center gap-2 rounded-full bg-ink text-[13.5px] font-semibold text-bg transition hover:opacity-90">
          <XLogo className="size-3" />
          {t("Post on X")}
        </a>
        {canShare ? (
          <Button variant="outline" onClick={() => navigator.share({ title, text, url }).catch(() => {})}>
            {t("More options")}
          </Button>
        ) : (
          <Button variant="outline" onClick={onClose}>
            {t("Done")}
          </Button>
        )}
      </div>
    </Modal>
  );
}
