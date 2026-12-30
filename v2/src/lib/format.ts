import { NETWORK } from "@/config/network";
import type { T } from "@/lib/i18n";

const sub = "₀₁₂₃₄₅₆₇₈₉";

/** A small price like 0.0000000159 becomes 0.0₇159, the way trading screens show it. */
export function fmtPrice(n: number | null | undefined): string {
  if (n == null || !isFinite(n)) return "—";
  if (n === 0) return "0";
  if (n >= 1) return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
  const s = n.toFixed(20);
  const m = /^0\.(0+)(\d{1,4})/.exec(s);
  if (!m) return n.toPrecision(4);
  const zeros = m[1].length;
  if (zeros < 4) return n.toFixed(zeros + 4).replace(/0+$/, "");
  return `0.0${String(zeros).split("").map((d) => sub[+d]).join("")}${m[2].replace(/0+$/, "")}`;
}

/** Compact number: 1.2K, 3.4M */
export function fmtNum(n: number | null | undefined, digits = 2): string {
  if (n == null || !isFinite(n)) return "—";
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toFixed(digits).replace(/\.?0+$/, "") + "B";
  if (a >= 1e6) return (n / 1e6).toFixed(digits).replace(/\.?0+$/, "") + "M";
  if (a >= 1e3) return (n / 1e3).toFixed(digits).replace(/\.?0+$/, "") + "K";
  if (a >= 1) return n.toLocaleString("en-US", { maximumFractionDigits: digits });
  if (a === 0) return "0";
  return n.toPrecision(Math.max(1, digits));
}

export function fmtInt(n: number | null | undefined): string {
  if (n == null || !isFinite(n)) return "—";
  return Math.round(n).toLocaleString("en-US");
}

/** An amount of OKB with its symbol: 0.0123 OKB */
export function fmtOkb(n: number | null | undefined, digits = 4): string {
  if (n == null || !isFinite(n)) return "—";
  const a = Math.abs(n);
  const d = a >= 100 ? 1 : a >= 1 ? 3 : digits;
  return `${n.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: 0 })} ${NETWORK.symbol}`;
}

/** An amount of any coin with its symbol, with enough digits for small amounts: 0.0001234 wNVDAx, 12.5 USDC. */
export function fmtCoin(n: number | null | undefined, symbol: string): string {
  if (n == null || !isFinite(n)) return "—";
  const a = Math.abs(n);
  const d = a >= 100 ? 1 : a >= 1 ? 3 : a === 0 ? 0 : Math.min(12, Math.max(4, 3 - Math.floor(Math.log10(a))));
  return `${n.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: 0 })} ${symbol}`;
}

export function fmtUsd(n: number | null | undefined): string {
  if (n == null || !isFinite(n)) return "—";
  const a = Math.abs(n);
  if (a >= 1e3) return "$" + fmtNum(n, 2);
  return "$" + n.toLocaleString("en-US", { maximumFractionDigits: a >= 1 ? 2 : 4, minimumFractionDigits: a >= 1 && n % 1 ? 2 : 0 });
}

export function fmtPct(n: number | null | undefined, signed = true): string {
  if (n == null || !isFinite(n)) return "—";
  const s = (signed && n > 0 ? "+" : "") + n.toFixed(Math.abs(n) >= 100 ? 0 : 1) + "%";
  return s;
}

export function shortAddr(a: string | null | undefined, head = 6, tail = 4): string {
  if (!a) return "";
  return a.length > head + tail + 1 ? `${a.slice(0, head)}…${a.slice(-tail)}` : a;
}

/** The page's language. */
const lang = () => document.documentElement.lang || "en";
/** Seconds, minutes, hours and days as each language puts them after a number. */
const UNITS: Record<string, readonly [string, string, string, string]> = {
  en: ["s", "m", "h", "d"],
  ko: ["초", "분", "시간", "일"],
  zh: ["秒", "分钟", "小时", "天"],
  ja: ["秒", "分", "時間", "日"],
  es: ["s", "min", "h", "d"],
  vi: [" giây", " phút", " giờ", " ngày"],
  ru: ["с", "м", "ч", "д"],
};
const units = () => UNITS[lang()] ?? UNITS.en;

/** "12s", "4m", "3h", "2d", or a date after a month */
export function ago(ts: number | null | undefined, now = Date.now() / 1000): string {
  if (!ts) return "—";
  const d = Math.max(0, now - ts);
  const [s, m, h, day] = units();
  if (d < 60) return `${Math.floor(d)}${s}`;
  if (d < 3600) return `${Math.floor(d / 60)}${m}`;
  if (d < 86400) return `${Math.floor(d / 3600)}${h}`;
  if (d < 86400 * 30) return `${Math.floor(d / 86400)}${day}`;
  return shortDate(ts);
}
/** A length of time: "3d 4h", "5h 12m", "40m" */
export function duration(sec: number): string {
  const [, m, h, day] = units();
  if (sec < 60) return `<1${m}`;
  const d = Math.floor(sec / 86400);
  const hr = Math.floor((sec % 86400) / 3600);
  const min = Math.floor((sec % 3600) / 60);
  if (d) return hr ? `${d}${day} ${hr}${h}` : `${d}${day}`;
  if (hr) return min ? `${hr}${h} ${min}${m}` : `${hr}${h}`;
  return `${min}${m}`;
}
/** "24h", "7d", "15m" on a button: Russian has letters of its own for these, the other languages write them this way. */
export const period = (s: string) => (lang() === "ru" ? s.replace(/[smhd]$/, (c) => ({ s: "с", m: "м", h: "ч", d: "д" })[c]!) : s);
/** "Aug 8", in the page's language. */
export const shortDate = (ts: number) => new Date(ts * 1000).toLocaleDateString(lang(), { month: "short", day: "numeric" });
/** "Aug 8, 11:46 PM", in the page's language; a date of another year comes with the year and without the time. */
export function dateTime(ts: number): string {
  const d = new Date(ts * 1000);
  const thisYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleString(lang(), { month: "short", day: "numeric", ...(thisYear ? { hour: "2-digit", minute: "2-digit" } : { year: "numeric" }) });
}
/** The same to the second, for hints. */
export const fullDateTime = (ts: number) => new Date(ts * 1000).toLocaleString(lang(), { dateStyle: "medium", timeStyle: "medium" });
/** Older than a month: `ago` gives a date, so no "… ago" around it. */
export const isOld = (ts: number, now = Date.now() / 1000) => now - ts >= 86400 * 30;

/** "1 trade", "12 trades" */
export const tradesText = (t: T, n: number) => (n === 1 ? t("1 trade") : t("{n} trades", { n: fmtInt(n) }));

/** A stable small integer for an address: used to place tokens in the lattice and color their placeholders. */
export function addrHash(a: string): number {
  let h = 2166136261;
  for (let i = 0; i < a.length; i++) h = Math.imul(h ^ a.charCodeAt(i), 16777619);
  return h >>> 0;
}
