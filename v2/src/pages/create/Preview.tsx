import { SUPPLY, V3_FEE_BPS } from "@/config/contracts";
import { NETWORK } from "@/config/network";
import type { Quote } from "@/config/quotes";
import { TokenCard } from "@/components/token";
import { Copy, cx, Eyebrow, PixelGlyph } from "@/components/ui";
import { useMoney } from "@/lib/api";
import type { LaunchKind } from "@/lib/chain/launch";
import { fmtCoin, fmtInt, fmtNum, fmtUsd, shortAddr } from "@/lib/format";
import { useT } from "@/lib/i18n";
import type { PermitFacts } from "@/lib/pq/statement";
import { isNative } from "@/lib/quote";
import type { Token } from "@/lib/types";
import { progressAfter, raiseOf, type FirstBuy, type Start } from "./api";
import { RoadScene } from "./RoadScene";

// The aside of the launch page: the token card exactly as the board will show it, updated while typing, with the
// address the token will have; and the road from launch to graduation with the launch's fixed terms.

export interface PreviewProps {
  kind: LaunchKind;
  image: string;
  name: string;
  symbol: string;
  description: string;
  /** A launch is on its way. */
  launching: boolean;
  buy?: FirstBuy;
  /** Where a launch on this pair starts; undefined until the network answers. */
  start?: Start;
  quote: Quote;
  /** The pair's token in dollars, 0 when unknown. */
  quoteUsd: number;
  /** The token's address-to-be, once it is found. */
  address?: string;
  connected: boolean;
  tax?: PermitFacts["tax"];
  creatorShareBps: number;
}

/** What the numbers of both panels are made of. */
function useTerms(p: PreviewProps) {
  const money = useMoney();
  const s = p.start;
  const q = p.quote;
  const native = isNative(q);
  /** An amount of the pair's token as a cap: in dollars when its price is known, else in the token. */
  const capOf = (x: number) => (native ? money(x) : p.quoteUsd > 0 ? fmtUsd(x * p.quoteUsd) : fmtCoin(x, q.symbol));
  const price0 = s?.price0 ?? 0;
  const price1 = p.buy?.price ?? price0;
  const progress = s && p.buy ? progressAfter(s, q, p.buy) : 0;
  const target = s ? raiseOf(s, q) : 0;
  return { s, q, native, capOf, price0, price1, progress, raised: target ? fmtCoin(target, q.symbol) : "—" };
}

export function Preview(p: PreviewProps) {
  const t = useT();
  const { s, q, native, capOf, price0, price1, progress } = useTerms(p);
  const now = Math.floor(Date.now() / 1000);
  const card = {
    address: p.address ?? `preview:${p.name}:${p.symbol}`,
    kind: p.kind,
    venue: p.kind === "v3" ? "v3" : "curve",
    creator: "",
    name: p.name || t("Your token"),
    symbol: p.symbol || t("TICKER"),
    image: p.image,
    description: p.description,
    twitter: "",
    telegram: "",
    website: "",
    quote: q.address,
    total_supply: SUPPLY,
    price: price1,
    initial_price: price0,
    graduated: false,
    created_at: now,
    last_trade_at: now,
    quantum: 1,
    tax: p.kind === "tax" ? { buy_bps: p.tax?.buy ?? 0, sell_bps: p.tax?.sell ?? 0, dividend_bps: p.tax?.dividend ?? 0, creator_bps: p.tax?.creator ?? 0, burn_bps: p.tax?.burn ?? 0, curve_fee_bps: s?.kind === "tax" ? s.curveFeeBps : 100, distributor: "" } : null,
    mcap: price1 * SUPPLY,
    progress,
  } as unknown as Token;

  return (
    <section className="panel frame relative overflow-hidden p-4 sm:p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <Eyebrow className="text-ink">{t("Live preview")}</Eyebrow>
        <span className="label text-[9.5px]">{t("as the board shows it")}</span>
      </div>
      <div className="grid items-start gap-4 min-[420px]:grid-cols-[minmax(0,214px)_minmax(0,1fr)]">
        <div className="relative mx-auto w-full max-w-[230px]">
          {/* the real board card, made inert so the preview can't navigate */}
          <div inert aria-hidden>
            <TokenCard tk={card} capLabel={p.buy ? t("After your first buy") : t("Starting mcap")} capIn={native ? undefined : { symbol: q.symbol, usd: p.quoteUsd }} />
          </div>
          {p.launching && (
            <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-[14px] border border-accent/60">
              <div className="h-full w-full animate-[scan_1.4s_linear_infinite] bg-gradient-to-b from-transparent via-accent/30 to-transparent" />
            </div>
          )}
        </div>
        <dl className="grid min-w-0 gap-3 text-[12.5px]">
          <div>
            <dt className="label text-[10px]">{t("Its address")}</dt>
            <dd className="num mt-1 min-w-0">
              {p.address ? (
                <Copy text={p.address} className="rise text-ink">
                  <span>
                    {shortAddr(p.address).slice(0, -4)}
                    <b className="font-semibold text-accent">{p.address.slice(-4)}</b>
                  </span>
                </Copy>
              ) : p.connected ? (
                <span className="blink text-muted">{t("looking for …0196")}</span>
              ) : (
                <span className="text-muted">{t("once a wallet is connected")}</span>
              )}
            </dd>
          </div>
          <div>
            <dt className="label text-[10px]">{t("Starting mcap")}</dt>
            <dd className="num mt-1 text-[15px] text-ink">{s ? capOf(price0 * SUPPLY) : "—"}</dd>
            {s && !native && p.quoteUsd > 0 && <dd className="num mt-0.5 text-[11.5px] text-muted">{fmtCoin(price0 * SUPPLY, q.symbol)}</dd>}
          </div>
          {p.buy && (
            <div>
              <dt className="label text-[10px]">{t("After your first buy")}</dt>
              <dd className="num mt-1 text-[15px] text-ink">{capOf(price1 * SUPPLY)}</dd>
              <dd className="mt-0.5 text-[11.5px] text-muted">{t("{p}% of the way to graduation", { p: progress < 0.01 ? "<0.01" : progress.toFixed(progress < 10 ? 2 : 0) })}</dd>
            </div>
          )}
        </dl>
      </div>
    </section>
  );
}

export function Road(p: PreviewProps) {
  const t = useT();
  const { s, q, progress, raised } = useTerms(p);
  return (
    <section className="panel p-4 sm:p-5">
      <Eyebrow className="mb-4">{t("The road to graduation")}</Eyebrow>
      <ol className="relative grid grid-cols-3 gap-2">
        <RoadScene />
        {[
          { seed: 3, title: t("Launch"), sub: t("Signed, at its own address"), on: true },
          {
            seed: 11,
            title: p.kind === "v3" ? t("In pool") : t("On the curve"),
            sub: p.kind === "v3" ? t("Trades on Uniswap V3 from the first block") : t("The price climbs with every buy, dividends start"),
            on: progress > 0 || p.launching,
          },
          {
            seed: 29,
            title: t("Graduated"),
            sub: p.kind === "v3" ? t("Once its pool holds {a}", { a: raised }) : t("At {a}, it moves to a Uniswap pair", { a: raised }),
            on: progress >= 100,
          },
        ].map((x, i) => (
          <li key={i} className="relative min-w-0 text-center">
            <span className={cx("relative z-[1] mx-auto grid size-9 place-items-center rounded-[10px] border bg-panel transition", x.on ? (i === 2 ? "border-gold/60" : "border-accent/60") : "border-line-2")}>
              <PixelGlyph seed={x.seed} size={26} className={x.on ? "" : "opacity-40"} />
            </span>
            <span className="mt-2 block truncate text-[13px] font-semibold">{x.title}</span>
            <span className="mt-0.5 block text-[11.5px] leading-snug text-muted">{x.sub}</span>
          </li>
        ))}
      </ol>

      <dl className="mt-5 space-y-2 border-t border-line pt-4 text-[13px]">
        <Fact k={t("Pair")} v={`${p.symbol ? "$" + p.symbol : t("TICKER")} / ${q.symbol}`} />
        <Fact k={t("Total supply")} v={fmtInt(SUPPLY)} />
        {p.kind === "v3" ? (
          <Fact k={t("Trading fee")} v={t("{p}%, {c}% of it yours", { p: V3_FEE_BPS / 100, c: fmtNum(p.creatorShareBps / 100) })} />
        ) : (
          <Fact
            k={t("Tax")}
            v={s?.kind === "tax" && p.tax ? t("buy {b}%, sell {s}%, plus {c}% on the curve", { b: p.tax.buy / 100, s: p.tax.sell / 100, c: s.curveFeeBps / 100 }) : "—"}
          />
        )}
        <Fact k={t("Liquidity")} v={p.kind === "v3" ? t("whole supply, locked at launch") : t("locked at graduation")} />
        <Fact k={t("Network")} v={NETWORK.name} />
      </dl>
    </section>
  );
}

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="shrink-0 text-muted">{k}</dt>
      <dd className="num min-w-0 text-right text-[12.5px] text-ink">{v}</dd>
    </div>
  );
}
