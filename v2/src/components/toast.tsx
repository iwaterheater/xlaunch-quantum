import { useSyncExternalStore } from "react";
import { useT } from "@/lib/i18n";
import { cx } from "./ui";

// Small toasts for transactions and signed actions: toast({ title, body, tone, href }).
// Returns an id; pass the same id again to update a toast in place (pending → done).

export interface Toast {
  id: string;
  title: string;
  body?: string;
  tone?: "info" | "ok" | "error" | "pending";
  href?: string;
  hrefLabel?: string;
  ttl?: number;
}

let items: Toast[] = [];
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const timers = new Map<string, ReturnType<typeof setTimeout>>();

export function toast(t: Omit<Toast, "id"> & { id?: string }): string {
  const id = t.id ?? Math.random().toString(36).slice(2);
  const next = { ...t, id } as Toast;
  items = items.some((x) => x.id === id) ? items.map((x) => (x.id === id ? next : x)) : [...items, next].slice(-4);
  emit();
  clearTimeout(timers.get(id));
  if (next.tone !== "pending") timers.set(id, setTimeout(() => dismiss(id), next.ttl ?? (next.tone === "error" ? 9000 : 5500)));
  return id;
}
export function dismiss(id: string) {
  items = items.filter((x) => x.id !== id);
  emit();
}

const tones = {
  info: "before:bg-muted",
  ok: "before:bg-up",
  error: "before:bg-down",
  pending: "before:bg-accent before:animate-pulse",
};

export function Toaster() {
  const tr = useT();
  const list = useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => items,
  );
  return (
    <div className="pointer-events-none fixed right-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-[90] lg:bottom-14 flex w-[min(380px,calc(100vw-32px))] flex-col gap-2">
      {list.map((t) => (
        <div
          key={t.id}
          role="status"
          className={cx(
            "panel rise pointer-events-auto relative overflow-hidden py-3 pr-9 pl-5 before:absolute before:inset-y-0 before:left-0 before:w-[3px]",
            tones[t.tone ?? "info"],
          )}
        >
          <div className="text-[13.5px] font-medium">{t.title}</div>
          {t.body && <div className="mt-0.5 text-[12.5px] break-words text-muted">{t.body}</div>}
          {t.href && (
            <a href={t.href} target="_blank" rel="noreferrer" className="label mt-1.5 inline-block text-accent hover:underline">
              {t.hrefLabel ?? `${tr("View")} ↗`}
            </a>
          )}
          <button onClick={() => dismiss(t.id)} className="absolute top-2.5 right-2.5 text-[12px] text-subtle hover:text-ink" aria-label={tr("Close")}>
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
