import { useSyncExternalStore } from "react";
import { NETWORK } from "@/config/network";
import type { TxErrorKind } from "@/lib/chain/errors";
import type { Call, Trade } from "@/lib/types";
import type { PositionView, TokenFull } from "./types";

// Pure helpers for the token page: numbers, positions, small saved settings.

// ---------------------------------------------------------------- numbers
/** A plain number with sensible precision: 0.0123, 1.234, 12.3K. */
export function num(n: number, sig = 4): string {
  if (!n || !isFinite(n)) return "0";
  const a = Math.abs(n);
  if (a >= 10 ** sig) return compact(n);
  if (a >= 0.001) return n.toPrecision(sig).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  if (a >= 1e-12) {
    const z = -Math.floor(Math.log10(a)) - 1;
    return n.toFixed(z + 3).replace(/0+$/, "").replace(/\.$/, "");
  }
  return n.toExponential(2);
}
/** 1.23K, 4.56M. */
export function compact(n: number, d = 2): string {
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toFixed(d) + "B";
  if (a >= 1e6) return (n / 1e6).toFixed(d) + "M";
  if (a >= 1e3) return (n / 1e3).toFixed(d) + "K";
  if (a >= 1) return n.toFixed(d);
  return num(n);
}
export const okbStr = (n: number) => `${num(n)} ${NETWORK.symbol}`;
export const signedWith = (fmt: (n: number) => string, n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${fmt(Math.abs(n))}`;
export const pctStr = (n: number, d = 1) => `${n > 0 ? "+" : ""}${Math.abs(n) >= 1000 ? Math.round(n).toLocaleString("en-US") : n.toFixed(d)}%`;
export const shareStr = (n: number) => (n > 0 && n < 0.01 ? "<0.01%" : `${n.toFixed(2)}%`);
export const toneOf = (n: number) => (n > 0 ? "text-up" : n < 0 ? "text-down" : "text-muted");

/** Two letters for a marker: from the profile name or the address. */
export const initials = (address: string, p?: { name?: string } | null) => (p?.name || address.slice(2, 4)).slice(0, 2).toUpperCase();

/** A website from the token's metadata, only when it is a plain http(s) link. */
export function safeUrl(v?: string | null): string {
  const s = (v ?? "").trim();
  return /^https?:\/\/[^\s"'<>]+$/i.test(s) ? s : "";
}
/** A handle or link for X / Telegram turned into a link. */
export function socialUrl(v: string | null | undefined, base: string): string {
  const s = (v ?? "").trim();
  if (/^https?:\/\//i.test(s)) return safeUrl(s);
  if (/^@?[A-Za-z0-9_]{1,64}$/.test(s)) return base + s.replace(/^@/, "");
  return "";
}

/** The least a trade may return at the given slippage (capped at MAX_SLIPPAGE). */
export const minOut = (x: bigint, slipBps: number) => (x * BigInt(10000 - clampSlippage(slipBps))) / 10000n;

// ---------------------------------------------------------------- positions
/** The coin's market as one constant product, in OKB, to value a balance after fees and price impact:
 *  - a V3 coin's pool is a single position from the launch price up, so k follows from the supply and that price;
 *  - a dividend coin's curve starts with virtual reserves, worked back from its start price, its coins and its target;
 *  - after graduation a dividend coin trades in a plain Uniswap V2 pair. */
function sellModel(tk: TokenFull): { k: number; keep: number } | null {
  const p0 = tk.initial_price_native ?? tk.initial_price;
  const now = tk.price_native ?? tk.price;
  // k is worked out in the pair's token and moved to OKB at the rate behind the coin's current price
  const rate = now > 0 ? tk.price / now : 1;
  if (tk.venue === "v3") return p0 > 0 ? { k: tk.total_supply ** 2 * p0 * rate, keep: 0.99 } : null;
  if (tk.venue === "curve") {
    const raise = tk.raise_target_native ?? tk.raise_target;
    const sold = tk.curve_supply;
    if (!(raise > p0 * sold) || !(p0 > 0)) return null;
    const tokens = (raise * sold) / (raise - p0 * sold);
    return { k: p0 * tokens ** 2 * rate, keep: 1 - ((tk.tax?.curve_fee_bps ?? 0) + (tk.tax?.sell_bps ?? 0)) / 10_000 };
  }
  return tk.dex_eth && tk.dex_token ? { k: tk.dex_eth * tk.dex_token, keep: 0.997 * (1 - (tk.tax?.sell_bps ?? 0) / 10_000) } : null;
}
/** What selling `amount` coins now would bring, in OKB. */
export function sellValue(amount: number, price: number, model: ReturnType<typeof sellModel>): number {
  if (amount <= 0 || price <= 0) return 0;
  if (!model) return amount * price;
  const coins = Math.sqrt(model.k / price);
  const okb = Math.sqrt(model.k * price);
  return ((okb * amount) / (coins + amount)) * model.keep;
}

/**
 * The connected wallet's position in a coin: the API's position, plus trades that landed after it was computed,
 * revalued with the live on-chain balance and what selling it now would bring.
 */
export function positionFor(api: PositionView | undefined, tk: TokenFull, extra: Trade[] = [], liveBalance?: number): PositionView | undefined {
  if (!api && !extra.length) return undefined;
  const supply = tk.total_supply;
  const o: PositionView = api ?? {
    address: tk.address.toLowerCase(),
    name: tk.name,
    symbol: tk.symbol,
    image: tk.image,
    hidden: false,
    graduated: !!tk.graduated,
    balance: 0,
    value: 0,
    value24h: 0,
    mcap: 0,
    avgEntryMcap: 0,
    bought: 0,
    sold: 0,
    spent: 0,
    received: 0,
    realized: 0,
    unrealized: 0,
    pnl: 0,
    pnlPct: 0,
    firstBuy: null,
    lastTrade: null,
    trades: 0,
    open: false,
  };
  let bought = o.bought ?? 0;
  let sold = o.sold ?? 0;
  let spent = o.spent;
  let received = o.received;
  let bal = o.balance;
  for (const x of extra) {
    if (x.is_buy) {
      spent += x.eth;
      bought += x.amount;
      bal += x.amount;
    } else {
      received += x.eth;
      sold += x.amount;
      bal = Math.max(0, bal - x.amount);
    }
  }
  const costPer = bought > 0 ? spent / bought : 0;
  const b0 = liveBalance ?? bal;
  const b = b0 < 0.000001 ? 0 : b0;
  const value = sellValue(b, tk.price, sellModel(tk));
  const realized = received - costPer * Math.min(sold, bought);
  const unrealized = b > 0 && costPer > 0 ? value - costPer * b : 0;
  const pnl = realized + unrealized;
  const z = (n: number) => (Math.abs(n) < 1e-12 ? 0 : n);
  return {
    ...o,
    balance: b,
    value,
    mcap: tk.price * supply,
    avgEntryMcap: costPer * supply,
    bought,
    sold,
    spent,
    received,
    realized: z(realized),
    unrealized: z(unrealized),
    pnl: z(pnl),
    pnlPct: spent > 0 ? z((pnl / spent) * 100) : 0,
    trades: (o.trades ?? 0) + extra.length,
    lastTrade: extra.length ? Math.max(o.lastTrade ?? 0, ...extra.map((x) => Math.floor(x.ts))) : o.lastTrade,
    open: value > 1e-12 || b > 1,
  };
}

/** Basis points of a bag to sell so the wallet gets back what it put in, or null when that's done or impossible. */
export function takeOutCostBps(p: Pick<PositionView, "spent" | "received" | "value">): number | null {
  const need = p.spent - p.received;
  if (need <= 0 || p.value <= need) return null;
  return Math.min(10000, Math.ceil((need / p.value) * 10000));
}

/** Calls with the most likes in the last hour float to the top, marked hot. */
export function hotFirst<C extends Call>(list: C[]): (C & { hot: boolean })[] {
  const top = [...list]
    .filter((c) => (c.likes_hour ?? 0) > 0)
    .sort((a, b) => (b.likes_hour ?? 0) - (a.likes_hour ?? 0) || (b.likes ?? 0) - (a.likes ?? 0) || b.created_at - a.created_at)
    .slice(0, 3);
  const ids = new Set(top.map((c) => c.id));
  return [...top.map((c) => ({ ...c, hot: true })), ...list.filter((c) => !ids.has(c.id)).map((c) => ({ ...c, hot: false }))];
}

// ---------------------------------------------------------------- transactions
/** Tells the backend a trade failed, so failures can be studied. No amounts and no address: the kind, the wallet app and the reason. */
export function reportTradeFailure(body: { kind: TxErrorKind; side: "buy" | "sell"; sent: boolean; wallet: string; pool: boolean; slip: number; text: string }) {
  fetch("/api/trade-failure", { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => {});
}

/** A typed decimal: digits and one dot, or null when the keystroke isn't one. */
export function decimalInput(v: string): string | null {
  const s = v.replace(",", ".");
  return /^\d*\.?\d*$/.test(s) ? s : null;
}

// ---------------------------------------------------------------- small persisted settings
function store<V>(key: string, read: (raw: string | null) => V, write: (v: V) => string) {
  let value: V;
  try {
    value = read(localStorage.getItem(key));
  } catch {
    value = read(null);
  }
  const subs = new Set<() => void>();
  return {
    get: () => value,
    set(v: V) {
      value = v;
      try {
        localStorage.setItem(key, write(v));
      } catch {}
      subs.forEach((f) => f());
    },
    use(): V {
      return useSyncExternalStore(
        (f) => (subs.add(f), () => subs.delete(f)),
        () => value,
      );
    },
  };
}

/** Dollars or OKB for the position figures. */
export const positionUnit = store<"usd" | "okb">(
  "xl-position-unit",
  (r) => (r === "okb" ? "okb" : "usd"),
  (v) => v,
);
/** Dollars or OKB for the amounts in a trader's trade list. */
export const tradeAmountUnit = store<"usd" | "okb">(
  "xl-trade-amount-unit",
  (r) => (r === "usd" ? "usd" : "okb"),
  (v) => v,
);

// Slippage in basis points. 15% by default (the owner's call, 2026-12-08: memecoin pools move fast and a tighter
// default fails too many trades). Whoever orders transactions around a trade can take up to the slippage, so the
// panel warns above SLIPPAGE_WARN and nothing above MAX_SLIPPAGE is accepted.
export const DEFAULT_SLIPPAGE = 1500;
export const SLIPPAGE_WARN = 1500;
export const MAX_SLIPPAGE = 2500;
/** A slippage the site will use: whole bps from 1 to MAX_SLIPPAGE. */
export const clampSlippage = (bps: number) => (Number.isFinite(bps) ? Math.min(MAX_SLIPPAGE, Math.max(1, Math.round(bps))) : DEFAULT_SLIPPAGE);

const slippageStore = store<number>(
  "xl-slippage-bps",
  (r) => {
    const n = Number(r);
    return r !== null && n >= 1 ? clampSlippage(n) : DEFAULT_SLIPPAGE;
  },
  String,
);
export const slippage = { ...slippageStore, set: (bps: number) => slippageStore.set(clampSlippage(bps)) };

export interface Presets {
  /** Buy amounts someone set, by the pair's symbol; unset ones are the pair's defaults (lib/quote.ts). */
  buy: Record<string, string[]>;
  sell: number[];
  slip: number[];
}
export const DEFAULT_PRESETS: Presets = { buy: {}, sell: [25, 50, 75, 100], slip: [500, 1000, 1500, 2500] };
const fourOf = (a: unknown): a is unknown[] => Array.isArray(a) && a.length === 4;
export const presets = store<Presets>(
  "xl-trade-presets",
  (r) => {
    try {
      const p = JSON.parse(r ?? "null") as Presets | null;
      if (p && p.buy && typeof p.buy === "object" && fourOf(p.sell) && fourOf(p.slip)) return { ...p, slip: p.slip.map((x) => clampSlippage(Number(x))) };
    } catch {}
    return DEFAULT_PRESETS;
  },
  (v) => JSON.stringify(v),
);

export const CHART_MIN_H = 260;
export const CHART_MAX_H = 1000;
export const chartDefaultHeight = () => (typeof window !== "undefined" && window.innerWidth < 640 ? 400 : 520);
export const chartHeight = store<number>(
  "xl-chart-height",
  (r) => {
    const n = Number(r);
    return n >= CHART_MIN_H && n <= CHART_MAX_H ? n : chartDefaultHeight();
  },
  (v) => String(Math.round(v)),
);
