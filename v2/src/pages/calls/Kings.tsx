import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { cleanSymbol } from "@/components/token";
import { cx, Skeleton, TokenImage } from "@/components/ui";
import { useCallKings, useMoney } from "@/lib/api";
import { fmtInt } from "@/lib/format";
import { useT } from "@/lib/i18n";
import type { CallKing } from "@/lib/types";
import { ChipPodium } from "@/components/ChipPodium";
import { Name, PersonAvatar } from "../profile/Name";
import { profileHref } from "../profile/links";
import { tn } from "./CallCard";

// Today's top callers: the ten calls whose token climbed the most (peak market cap over market cap at the call)
// since the day began. Collapsible, and the choice is remembered.

const OPEN_KEY = "xl-call-kings-open";
export const multiple = (m: number) => `${m >= 100 ? m.toFixed(0) : m >= 2 ? m.toFixed(1) : m.toFixed(2)}x`;

function Crown({ className = "size-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={cx("shrink-0 text-accent", className)}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M4 8l4 4 4-7 4 7 4-4-2 10H6z" />
      <circle cx="12" cy="5" r="1" fill="currentColor" />
    </svg>
  );
}

function Chip({ king }: { king: CallKing }) {
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 rounded-full border border-line bg-panel-2 pr-2.5 pl-1.5">
      <span className="num w-4 text-center text-[11px] text-subtle">{king.rank}</span>
      <Link to={profileHref(king.address)} className="flex min-w-0 items-center gap-2 hover:text-accent">
        <PersonAvatar address={king.address} profile={king.profile} size={26} />
        <Name address={king.address} profile={king.profile} className="max-w-[120px] text-[12px] font-medium whitespace-nowrap" />
      </Link>
      <Link to={`/token/${king.token}`} title={king.symbol} className="flex items-center gap-1.5">
        <TokenImage src={king.image} address={king.token} size={16} rounded="rounded-[4px]" />
        <span translate="no" className="num text-[12.5px] font-medium text-up">
          {multiple(king.multiple)}
        </span>
      </Link>
    </div>
  );
}

/** A row that scrolls sideways, with arrow buttons when there is more to see. */
function Scroller({ children }: { children: ReactNode }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => {
      const left = el.scrollLeft > 4;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
      setEdge((e) => (e.left === left && e.right === right ? e : { left, right }));
    };
    check();
    el.addEventListener("scroll", check, { passive: true });
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", check);
      ro.disconnect();
    };
  }, [children]);
  const by = (dir: number) => ref.current?.scrollBy({ left: dir * Math.max(160, ref.current.clientWidth * 0.7), behavior: "smooth" });
  const arrow = (side: "left" | "right") => (
    <div
      className={cx(
        "pointer-events-none absolute inset-y-0 flex w-14 items-center",
        side === "left" ? "left-0 justify-start bg-gradient-to-r from-panel pl-1" : "right-0 justify-end bg-gradient-to-l from-panel pr-1",
      )}
    >
      <button
        type="button"
        onClick={() => by(side === "left" ? -1 : 1)}
        aria-label={side === "left" ? t("Scroll left") : t("Scroll right")}
        className="pointer-events-auto grid size-7 place-items-center rounded-full border border-line-2 bg-panel text-muted hover:text-ink"
      >
        {side === "left" ? "‹" : "›"}
      </button>
    </div>
  );
  return (
    <div className="relative">
      <div ref={ref} className="no-scrollbar flex gap-1.5 overflow-x-auto overscroll-x-contain" style={{ scrollbarWidth: "none" }}>
        {children}
      </div>
      {edge.left && arrow("left")}
      {edge.right && arrow("right")}
    </div>
  );
}

export function Kings() {
  const t = useT();
  const money = useMoney();
  const { data, isLoading, isError } = useCallKings();
  const [open, setOpenState] = useState(() => {
    try {
      return localStorage.getItem(OPEN_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const setOpen = (v: boolean) => {
    setOpenState(v);
    try {
      localStorage.setItem(OPEN_KEY, v ? "1" : "0");
    } catch {}
  };
  const kings = Array.isArray(data?.kings) ? [...data.kings].sort((a, b) => a.rank - b.rank) : [];
  const lead = kings[0];

  return (
    <section className="panel frame overflow-hidden" aria-label={t("Today's top callers")}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 pt-4 sm:px-5">
        <div className="flex min-w-0 items-center gap-2">
          <Crown />
          <h2 className="display shrink-0 text-[15px]">{t("Today's top callers")}</h2>
          <span className="hidden truncate text-[12px] text-muted sm:inline">{t("Top 10 · by peak multiple since the call")}</span>
        </div>
        <div className="flex items-center gap-4">
          {data && (
            <span className="num hidden text-[11.5px] text-muted md:inline">
              {t("{n} calls", { n: fmtInt(data.calls_today) })} · {t("{n} callers", { n: fmtInt(data.callers_today) })}
            </span>
          )}
          {kings.length > 0 && (
            <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="label flex items-center gap-1 text-[10px] hover:text-ink">
              {open ? t("Hide") : t("Show")}
              <span className={cx("transition-transform", open ? "rotate-180" : "")}>▾</span>
            </button>
          )}
        </div>
      </div>

      {isLoading ? (
        <div className="p-4 sm:p-5">
          <Skeleton className="h-[180px]" />
        </div>
      ) : !kings.length ? (
        <p className="px-4 pt-3 pb-5 text-[13px] text-muted sm:px-5">
          {isError ? t("Couldn't load today's top callers. Retrying…") : t("No calls today yet. The first good one takes the crown.")}
        </p>
      ) : open ? (
        <div className="pb-4">
          <ChipPodium
            size="sm"
            className="px-4 pt-6 sm:px-5"
            code={t("Peak")}
            places={[0, 1, 2].map((place) => {
              const k = kings[place];
              return (
                k && {
                  key: String(k.id),
                  to: profileHref(k.address),
                  label: t("Number {n}: {v}", { n: place + 1, v: multiple(k.multiple) }),
                  avatar: (size: number) => <PersonAvatar address={k.address} profile={k.profile} size={size} />,
                  name: <Name address={k.address} profile={k.profile} className="justify-center" />,
                  value: <span translate="no">{multiple(k.multiple)}</span>,
                  valueClass: "text-up",
                  sub: (
                    <Link to={`/token/${k.token}`} className="flex h-4 max-w-full min-w-0 items-center gap-1 text-muted hover:text-ink">
                      <TokenImage src={k.image} address={k.token} size={14} rounded="rounded-[4px]" />
                      <span translate="no" className="truncate text-[11px] font-medium">
                        {cleanSymbol(k.symbol)}
                      </span>
                    </Link>
                  ),
                }
              );
            })}
          />
          {kings.length > 3 && (
            <div className="mt-2.5 px-4 sm:px-5">
              <Scroller>
                {kings.slice(3).map((k) => (
                  <Chip key={k.id} king={k} />
                ))}
              </Scroller>
            </div>
          )}
        </div>
      ) : (
        lead && (
          <div className="mx-4 mt-3 mb-4 flex items-center gap-3 rounded-[12px] border border-line bg-panel-2 px-3 py-2.5 sm:mx-5">
            <div className="flex shrink-0">
              {kings.slice(0, 3).map((k, i) => (
                <Link
                  key={k.id}
                  to={profileHref(k.address)}
                  className="relative -ml-2 first:ml-0"
                  style={{ zIndex: 3 - i }}
                  aria-label={t("Number {n}: {v}", { n: i + 1, v: multiple(k.multiple) })}
                >
                  <PersonAvatar address={k.address} profile={k.profile} size={28} className="ring-2 ring-panel-2" />
                </Link>
              ))}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-1 text-[13px] font-semibold whitespace-nowrap">
                <Crown className="size-3.5" />
                {tn(t("{name} called {symbol}"), {
                  name: (
                    <Link to={profileHref(lead.address)} className="flex min-w-0 hover:text-accent">
                      <Name address={lead.address} profile={lead.profile} />
                    </Link>
                  ),
                  symbol: (
                    <Link to={`/token/${lead.token}`} translate="no" className="shrink-0 hover:text-accent">
                      ${cleanSymbol(lead.symbol)}
                    </Link>
                  ),
                })}
              </div>
              <div className="num mt-0.5 truncate text-[11.5px] text-muted">
                {t("Called at {a} → peak {b}", { a: money(lead.mcap), b: money(lead.peak_mcap) })}
              </div>
            </div>
            <span translate="no" className="num shrink-0 text-[18px] font-medium text-up">
              {multiple(lead.multiple)}
            </span>
          </div>
        )
      )}
    </section>
  );
}
