import { useSyncExternalStore } from "react";

// A watchlist of token addresses, kept in this browser only.

const KEY = "xl-watch";
const subs = new Set<() => void>();
let cache: Set<string> | null = null;

function read(): Set<string> {
  if (cache) return cache;
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    cache = new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    cache = new Set();
  }
  return cache;
}

function write(next: Set<string>) {
  cache = next;
  try {
    localStorage.setItem(KEY, JSON.stringify([...next]));
  } catch {
    // private mode or full storage: the list still works until the page closes
  }
  subs.forEach((f) => f());
}

const subscribe = (f: () => void) => {
  subs.add(f);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) {
      cache = null;
      f();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    subs.delete(f);
    window.removeEventListener("storage", onStorage);
  };
};

export function useWatchlist() {
  const list = useSyncExternalStore(subscribe, read, () => new Set<string>());
  return {
    list,
    has: (address: string) => list.has(address.toLowerCase()),
    toggle: (address: string) => {
      const a = address.toLowerCase();
      const next = new Set(read());
      if (next.has(a)) next.delete(a);
      else next.add(a);
      write(next);
    },
  };
}
