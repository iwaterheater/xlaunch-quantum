import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useParams } from "react-router";
import { cleanSymbol } from "@/components/token";
import { Button, ButtonLink, cx, Empty, Skeleton, Tabs } from "@/components/ui";
import { BRAND } from "@/config/brand";
import { ApiError, useOutsideCalls, useTokenCalls } from "@/lib/api";
import { normalizeAddress } from "@/lib/chain/address";
import { useT } from "@/lib/i18n";
import { errMessage } from "@/lib/session";
import { useTitle } from "@/lib/title";
import { useCreatorTokens, useTokenFull, useTokenLive } from "@/pages/token/api";
import { CallButton, CallsTab } from "@/pages/token/Calls";
import { TokenChart } from "@/pages/token/Chart";
import { TokenHeader } from "@/pages/token/Header";
import { HoldersTab } from "@/pages/token/Holders";
import { MyTrades, PositionCard } from "@/pages/token/Position";
import { AboutCard, CreatorPayoutCard, CurveCard, DevTokens, DividendsCard } from "@/pages/token/Side";
import { TRADE_PANEL_ID, TRADE_SIDE_EVENT, TradePanel } from "@/pages/token/TradePanel";
import { TradesTab } from "@/pages/token/Trades";
import { TraderSheetHost } from "@/pages/token/TraderSheet";
import type { TokenFull } from "@/pages/token/types";

// /token/:address: header, chart, the trades / holders / calls tabs, and the trade panel with the position,
// the way to graduation, dividends, the creator's payout and the token's facts beside it.

type Tab = "trades" | "holders" | "mine" | "dev" | "calls";

export default function Token() {
  const t = useT();
  const { address = "" } = useParams();
  const valid = normalizeAddress(address);
  const a = valid ?? address.toLowerCase();
  const { data: tk, isLoading, error, refetch } = useTokenFull(valid ?? undefined);
  useTokenLive(a);
  useTitle(tk ? `${cleanSymbol(tk.symbol)} · ${tk.name}` : t("Token"));

  const missing = !valid || (error instanceof ApiError && error.status === 404);
  if (missing || (!isLoading && !error && !tk))
    return (
      <div className="py-10">
        <Empty
          title={t("Token not found")}
          sub={t("If you just launched it, give the indexer a few seconds.")}
          action={
            <ButtonLink to="/" variant="outline" arrow>
              {t("Back home")}
            </ButtonLink>
          }
        />
      </div>
    );
  if (error && !tk)
    return (
      <div className="py-10">
        <Empty
          title={t("Couldn't load this token")}
          sub={errMessage(error, t)}
          action={
            <Button variant="outline" onClick={() => refetch()}>
              {t("Try again")}
            </Button>
          }
        />
      </div>
    );
  if (!tk) return <PageSkeleton />;
  return <TokenPage tk={tk} key={a} />;
}

function PageSkeleton() {
  return (
    <div className="space-y-6 pb-12" aria-busy="true">
      <div className="flex flex-wrap items-center justify-between gap-5">
        <div className="flex items-center gap-4">
          <Skeleton className="size-16 rounded-[14px]" />
          <div className="space-y-2">
            <Skeleton className="h-7 w-40" />
            <Skeleton className="h-4 w-64" />
          </div>
        </div>
        <Skeleton className="h-12 w-full max-w-[520px]" />
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-6">
          <Skeleton className="h-[420px]" />
          <Skeleton className="h-64" />
        </div>
        <div className="space-y-4">
          <Skeleton className="h-[440px]" />
          <Skeleton className="h-40" />
        </div>
      </div>
    </div>
  );
}

/** Header height plus a gap: where the side column sticks when it fits on the screen. */
const SIDE_TOP = 88;
const SIDE_BOTTOM = 56;

/**
 * The side column sticks under the header while it fits the screen. Taller than the screen, it scrolls with the page
 * and sticks once its bottom is in view (a negative `top`), so nothing in it is ever cut off and it needs no
 * scrollbar of its own.
 */
function useStickySide(ref: RefObject<HTMLElement | null>) {
  const [top, setTop] = useState(SIDE_TOP);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setTop(Math.min(SIDE_TOP, window.innerHeight - SIDE_BOTTOM - el.offsetHeight));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [ref]);
  return top;
}

function TokenPage({ tk }: { tk: TokenFull }) {
  const t = useT();
  const [tab, setTab] = useState<Tab>("trades");
  const calls = useTokenCalls(tk.address);
  const outside = useOutsideCalls(tk.address);
  const callCount = (calls.data?.length ?? 0) + (outside.data?.calls.length ?? 0);
  const dev = useCreatorTokens(tk.creator);
  const n24 = tk.trades24h ?? 0;
  const side = useRef<HTMLElement>(null);
  const sideTop = useStickySide(side);
  const items: { value: Tab; label: string }[] = [
    { value: "trades", label: t("Trades") },
    { value: "holders", label: tk.holders !== undefined ? `${t("Holders")} ${tk.holders}` : t("Holders") },
    { value: "mine", label: t("My trades") },
    { value: "dev", label: dev.data ? `${t("Dev tokens")} ${dev.data.length}` : t("Dev tokens") },
    { value: "calls", label: callCount ? `${t("Calls")} ${callCount}` : t("Calls") },
  ];
  return (
    <div className="space-y-6 pb-12">
      {tk.hidden && (
        <p role="alert" className="rounded-[12px] border border-warn/40 bg-warn/10 px-4 py-3 text-[13px] text-ink">
          {t("{brand} has hidden this token's name and image after a report. It is still on-chain and nobody is stopped from trading it, so be careful.", { brand: BRAND })}
        </p>
      )}
      <TokenHeader tk={tk} />
      {/* Phones: chart, then the trade panel (then the position and the rest), then the tabs. Wide screens: the panel
          is a sticky column on the right, under the position. */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:grid-rows-[auto_1fr]">
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
          <TokenChart tk={tk} />
        </div>
        <aside ref={side} style={{ top: sideTop }} className="flex flex-col gap-4 lg:sticky lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
          <div className="max-lg:order-1 empty:hidden">
            <PositionCard tk={tk} />
          </div>
          <TradePanel tk={tk} />
          <div className="contents max-lg:[&>*]:order-2">
            <CurveCard tk={tk} />
            {tk.kind === "tax" && <DividendsCard tk={tk} />}
            {tk.kind === "tax" && <CreatorPayoutCard tk={tk} />}
            <AboutCard tk={tk} />
          </div>
        </aside>
        <section className="panel min-w-0 self-start lg:col-start-1 lg:row-start-2">
          <div className="flex items-center justify-between gap-3 border-b border-line px-3 py-2.5 sm:px-4">
            <div className="no-scrollbar -my-1 min-w-0 overflow-x-auto py-1 pr-2">
              <Tabs size="sm" value={tab} onChange={setTab} items={items} className="shrink-0" />
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <span className="num hidden text-[12px] text-muted sm:inline">{n24 === 1 ? t("1 trade 24h") : t("{n} trades 24h", { n: n24 })}</span>
              <CallButton tk={tk} onPosted={() => setTab("calls")} />
            </div>
          </div>
          <div className="p-2 sm:p-3">
            {tab === "trades" && <TradesTab tk={tk} />}
            {tab === "holders" && <HoldersTab tk={tk} />}
            {tab === "mine" && <MyTrades tk={tk} />}
            {tab === "dev" && <DevTokens tk={tk} tokens={dev.data} loading={dev.isLoading} error={dev.isError} />}
            {tab === "calls" && <CallsTab tk={tk} />}
          </div>
        </section>
      </div>
      <TraderSheetHost tk={tk} />
      <MobileTradeBar />
    </div>
  );
}

/** Phones and tablets: Buy and Sell over the tab bar while the trade panel is out of sight; either one scrolls to
 *  the panel set to that side. */
function MobileTradeBar() {
  const t = useT();
  const [panelSeen, setPanelSeen] = useState(true);
  useEffect(() => {
    const el = document.getElementById(TRADE_PANEL_ID);
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setPanelSeen(e.isIntersecting), { rootMargin: "-64px 0px -80px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const go = (side: "buy" | "sell") => {
    dispatchEvent(new CustomEvent(TRADE_SIDE_EVENT, { detail: side }));
    document.getElementById(TRADE_PANEL_ID)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const btn = "h-11 flex-1 rounded-full text-[14.5px] font-semibold text-bg active:scale-[0.98] transition";
  return (
    <div
      className={cx(
        "fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 border-t border-line bg-glass px-4 py-2.5 backdrop-blur-xl transition-transform duration-300 lg:hidden",
        panelSeen && "pointer-events-none translate-y-[calc(100%+5rem)]",
      )}
    >
      {/* Buy and Sell either side of the tab bar's raised launch button */}
      <div className="mx-auto flex max-w-[560px] gap-[76px]">
        <button type="button" onClick={() => go("buy")} className={cx(btn, "bg-up")}>
          {t("Buy")}
        </button>
        <button type="button" onClick={() => go("sell")} className={cx(btn, "bg-down")}>
          {t("Sell")}
        </button>
      </div>
    </div>
  );
}
