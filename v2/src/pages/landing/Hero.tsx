import { useMemo, useRef, useState } from "react";
import { DOMAIN, PLATFORM_TOKEN } from "@/config/brand";
import { NETWORK } from "@/config/network";
import { LogoMark } from "@/components/brand/Mark";
import { GroundPatch } from "@/components/Ground";
import { PqcComputer, type PqcHandle } from "@/components/PqcComputer";
import { ShieldIcon, TradeLine } from "@/components/token";
import { ButtonLink, cx, Stat } from "@/components/ui";
import { useLiveTape, useMoney, useStats, useToken, useTokens } from "@/lib/api";
import { fmtInt, tradesText } from "@/lib/format";
import { useT } from "@/lib/i18n";
import type { Trade } from "@/lib/types";

// The top of the home page: the launch computer in 3D across the whole width (components/PqcComputer.tsx), the words
// over its dark left side, the launchpad's figures and the live trades along the foot. Every trade shown in the list is
// also played on the board: the token's chip shows its logo and the trade, a signal runs from it, and the rocket answers.

export function Hero() {
  const t = useT();
  const board = useRef<PqcHandle>(null);
  const { data: stats } = useStats();
  const money = useMoney();
  // without WebGL2 the mark itself stands in for the board
  const [glFailed, setGlFailed] = useState(false);
  // The board mixes the biggest tokens, the ones closest to graduation and the most recently traded, so both states show
  // and many live trades start from a component of their own.
  const { data: biggest = [] } = useTokens({ sort: "mcap", limit: 12, spark: true }, { refetchInterval: 60_000 });
  const { data: hottest = [] } = useTokens({ sort: "graduating", filter: "climbing", limit: 6, spark: true }, { refetchInterval: 60_000 });
  const { data: active = [] } = useTokens({ sort: "active", limit: 10, spark: true }, { refetchInterval: 20_000 });
  const tokens = useMemo(() => {
    const seen = new Set<string>();
    return [...biggest.slice(0, 5), ...hottest.slice(0, 3), ...active].filter((tk) => !seen.has(tk.address) && !!seen.add(tk.address));
  }, [biggest, hottest, active]);

  // the processor's side says which signature a launch gets and, in turns with it, what the platform's own token is worth
  const { data: own } = useToken(PLATFORM_TOKEN, { refetchInterval: 10_000 });
  const cap = own ? money(own.mcap) : null;
  const capWords = own ? t("{sym} market cap", { sym: "$" + own.symbol }).toUpperCase() : "";
  const signs = useMemo(
    () => [
      { big: "ML-DSA-65", small: ["POST-QUANTUM SIGNATURES", "VERIFIED ON X LAYER"], hold: 6 },
      ...(cap ? [{ big: cap, small: [capWords], mark: true, hold: 12 }] : []),
    ],
    [cap, capWords],
  );

  const [tape, setTape] = useState<Trade[]>([]);
  // The first batch replays gently, so the board is alive at once.
  useLiveTape(20, (fresh, initial) => {
    const fire = (tr: Trade) => board.current?.pulse(tr.token, !!tr.is_buy, 0.6 + Math.min(1, Math.log10(1 + tr.eth * 10) / 2));
    if (initial) {
      setTape(fresh.slice(-5).reverse());
      fresh.slice(-5).forEach((tr, i) => setTimeout(() => fire(tr), 1800 + i * 1500));
    } else {
      fresh.forEach((tr, i) => setTimeout(() => fire(tr), i * 250));
      setTape((prev) => [...fresh.slice().reverse(), ...prev].slice(0, 5));
    }
  });

  // the callouts keep clear of the words (line by line for the headline), the live trades and the bar over the page
  const copy = useRef<HTMLDivElement>(null);
  const trades = useRef<HTMLElement>(null);
  const keepOut = () => {
    const out: DOMRect[] = [new DOMRect(0, 0, innerWidth, 84)];
    copy.current?.querySelectorAll("[data-keepout]").forEach((el) => {
      if (el.tagName === "H1") {
        const r = document.createRange();
        r.selectNodeContents(el);
        out.push(...Array.from(r.getClientRects()));
      } else out.push(el.getBoundingClientRect());
    });
    return out;
  };

  const share = stats ? Math.round(stats.creatorShareBps / 100) : null;
  const points = [
    t("Liquidity locked at launch"),
    share != null ? t("{p}% of trading fees to you", { p: share }) : null,
    t("Anti-snipe on by default"),
    stats?.launchFee === 0 ? t("No launch fee") : null,
  ].filter((x): x is string => !!x);

  return (
    // it starts under the floating bar, so the board runs to the top of the window
    <section className="relative isolate -mt-[66px] overflow-hidden border-b border-line sm:-mt-[68px]">
      <div ref={copy} className="relative min-[860px]:min-h-[clamp(620px,calc(100svh-96px),820px)]">
        {glFailed ? (
          <div className="relative grid h-[clamp(300px,88vw,420px)] place-items-center min-[860px]:absolute min-[860px]:inset-y-0 min-[860px]:right-0 min-[860px]:h-auto min-[860px]:w-[58%]">
            <div aria-hidden className="absolute inset-0 bg-[radial-gradient(circle_at_50%_55%,var(--accent-soft),transparent_60%)]" />
            <LogoMark size={300} className="relative" />
          </div>
        ) : (
          <PqcComputer
            ref={board}
            tokens={tokens}
            words={{ buy: t("BUY"), sell: t("SELL") }}
            signs={signs}
            onFail={() => setGlFailed(true)}
            keepOut={keepOut}
            panel={() => trades.current?.getBoundingClientRect()}
            className="relative h-[clamp(340px,96vw,460px)] min-[860px]:absolute min-[860px]:inset-0 min-[860px]:h-auto"
            callouts={[
              { id: "rocket", at: "rocket", offset: [30, -60], children: <Callout title={t("Every buy fires the engines")} sub={t("A buy lights the rocket lime, a sell lights it red")} /> },
              { id: "chip", at: "chip", offset: [44, 56], children: <Callout title={t("Signed with ML-DSA-65")} sub={t("New launches carry a post-quantum signature, checked by X Layer itself")} /> },
            ]}
          />
        )}
        {/* the words' side: dark, with the page's own ground showing through */}
        <div aria-hidden className="pointer-events-none absolute inset-y-0 left-0 hidden w-[56%] bg-gradient-to-r from-bg via-bg/88 via-55% to-transparent min-[860px]:block" />
        <GroundPatch className="absolute inset-y-0 left-0 hidden w-[46%] opacity-80 [mask-image:linear-gradient(90deg,#000_35%,transparent)] min-[860px]:block" />
        <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 hidden h-40 bg-gradient-to-t from-bg to-transparent min-[860px]:block" />
        {/* on a phone the board stands over the words: its foot fades into the page */}
        <div aria-hidden className="pointer-events-none relative z-[1] -mt-24 h-24 bg-gradient-to-t from-bg to-transparent min-[860px]:hidden" />

        <div className="pointer-events-none relative z-10 mx-auto flex max-w-[1680px] flex-col justify-between gap-8 px-5 pt-6 pb-8 min-[860px]:min-h-[inherit] min-[860px]:px-10 min-[860px]:pt-[112px] min-[860px]:pb-9">
          <div className="max-w-[640px]">
            <div data-keepout className="rise inline-flex items-center gap-2 rounded-[8px] border border-line-2 bg-glass px-2.5 py-1.5 font-mono text-[10.5px] tracking-[0.18em] text-accent uppercase backdrop-blur-md">
              <i className="blink size-1.5 bg-accent" />
              {DOMAIN} <span className="text-subtle">•</span> {t("{network} mainnet", { network: NETWORK.name })}
            </div>
            <h1 data-keepout className="display rise mt-5 text-[clamp(40px,4.7vw,80px)] leading-[0.98]">
              {t("Build something")}
              <br />
              {t("that feels")} <span className="text-grad">{t("inevitable.")}</span>
            </h1>
            <p data-keepout className="rise mt-5 max-w-[480px] text-[15px] leading-relaxed text-muted [animation-delay:120ms]">
              {t("Launch a token that trades on Uniswap from its first block, against OKB, USDC or a tokenized stock. Every new launch is signed with post-quantum cryptography that anyone can check on X Layer.")}
            </p>
            <div data-keepout className="rise pointer-events-auto mt-6 flex w-fit flex-wrap items-center gap-3 [animation-delay:200ms]">
              <ButtonLink to="/create" size="lg" arrow>
                {t("Launch a token")}
              </ButtonLink>
              <ButtonLink to="/quantum" size="lg" variant="outline">
                <ShieldIcon className="size-4 text-accent" />
                {t("Check a signature")}
              </ButtonLink>
            </div>
            <ul data-keepout className="rise mt-6 grid w-fit gap-x-7 gap-y-2 text-[13px] text-ink/85 [animation-delay:280ms] sm:grid-cols-2">
              {points.map((p) => (
                <li key={p} className="flex items-center gap-2">
                  <Tick />
                  {p}
                </li>
              ))}
            </ul>
          </div>

          <dl
            data-keepout
            // Two by two on a phone, and beside the live trades (absolute from 860px) until there is room for one row.
            className="grid w-full max-w-[680px] grid-cols-2 gap-x-6 gap-y-4 sm:max-[859px]:grid-cols-4 min-[860px]:max-w-[calc(100vw-440px)] min-[1200px]:w-auto min-[1200px]:max-w-none min-[1200px]:grid-cols-[repeat(4,minmax(9rem,max-content))] min-[1200px]:gap-x-8 min-[1200px]:[&_.label]:whitespace-nowrap"
          >
            <Stat
              label={t("Tokens launched")}
              value={stats ? fmtInt(stats.tokens) : "—"}
              sub={stats ? t("{n} in the last day", { n: fmtInt(stats.tokens24h) }) : undefined}
            />
            <Stat
              label={t("Volume 24h")}
              value={stats ? money(stats.volume24h) : "—"}
              sub={stats ? tradesText(t, stats.trades24h) : undefined}
            />
            <Stat
              label={t("Paid to creators & holders")}
              value={stats ? money(stats.creatorPaid + stats.dividendsPaid) : "—"}
              sub={stats ? t("{v} of it in dividends", { v: money(stats.dividendsPaid) }) : undefined}
            />
            <Stat label={t("Holders")} value={stats ? fmtInt(stats.holders) : "—"} sub={stats ? t("{n} trades in all", { n: fmtInt(stats.trades) }) : undefined} />
          </dl>
        </div>

        {/* live trades */}
        <aside
          ref={trades}
          data-keepout
          className="panel frame relative z-10 mx-5 mb-8 bg-glass p-3.5 backdrop-blur-md min-[860px]:absolute min-[860px]:right-10 min-[860px]:bottom-9 min-[860px]:mx-0 min-[860px]:mb-0 min-[860px]:w-[320px]"
        >
          <div className="mb-1.5 flex items-center justify-between">
            <div className="label flex items-center gap-2 text-ink">
              <i className="size-1.5 rounded-full bg-up blink" />
              {t("Live trades")}
            </div>
            <span className="label text-[9.5px]">{NETWORK.name}</span>
          </div>
          {/* fewer trades in a low window, where the list would lie over the processor's side */}
          <div className="flex flex-col divide-y divide-line min-[860px]:[@media(max-height:860px)]:[&>:nth-child(5)]:hidden min-[860px]:[@media(max-height:700px)]:[&>:nth-child(4)]:hidden">
            {tape.length ? (
              tape.map((tr) => (
                <div key={tr.id} className="rise">
                  <TradeLine tr={tr} compact />
                </div>
              ))
            ) : (
              <div className="py-6 text-center text-[12.5px] text-muted">{t("Listening for trades…")}</div>
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}

function Callout({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="max-w-[250px] rounded-[10px] border border-line-2 bg-glass px-3 py-2 backdrop-blur-md">
      <div className="text-[12.5px] font-semibold tracking-[-0.01em] text-ink">{title}</div>
      <div className="mt-0.5 text-[12px] leading-snug text-muted">{sub}</div>
    </div>
  );
}

export function Tick({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={cx("size-[15px] shrink-0 text-accent", className)} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M2.8 8.4 6.2 11.8 13.2 4.4" />
    </svg>
  );
}
