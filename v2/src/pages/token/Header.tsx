import { useEffect, useId, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";
import { LogoMark } from "@/components/brand/Mark";
import { cleanSymbol, feeOf, progressOf, ShieldIcon } from "@/components/token";
import { Avatar, Badge, Copy, cx, Delta, QuoteIcon, StateBadge, TokenImage, Who } from "@/components/ui";
import { BRAND, PLATFORM_TOKEN } from "@/config/brand";
import { explorerUrl, NETWORK } from "@/config/network";
import { useCoinUsd, useMoney, useProfile } from "@/lib/api";
import { fmtPrice, period, shortAddr } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { tokenQuote } from "@/lib/quote";
import { num, safeUrl, shareStr, socialUrl } from "./lib";
import { ShareDialog, tokenShareText, tokenUrl } from "./Share";
import type { TokenFull } from "./types";
import { Ago, HoverInfo } from "./ui";

// The top of the token page: image, names, state, creator, links, and the headline numbers with the burned and
// fee breakdowns.

function ZoomImage({ tk }: { tk: TokenFull }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [open]);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={t("Enlarge image")} className="shrink-0 cursor-zoom-in transition hover:brightness-105">
        <TokenImage src={tk.image} address={tk.address} size={64} rounded="rounded-[14px]" />
      </button>
      {open &&
        createPortal(
          <div role="dialog" aria-modal="true" aria-label={tk.name} onClick={() => setOpen(false)} className="fixed inset-0 z-[90] flex cursor-zoom-out items-center justify-center bg-black/70 p-6 backdrop-blur-sm">
            <div style={{ width: "min(520px, 85vh, 100vw - 48px)", height: "min(520px, 85vh, 100vw - 48px)" }}>
              {tk.image ? (
                <img src={tk.image} alt={tk.name} className="size-full rounded-[18px] border border-line object-cover" />
              ) : (
                <TokenImage address={tk.address} size={512} rounded="rounded-[18px]" className="!size-full" />
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

function OgBadge({ later }: { later: number }) {
  const t = useT();
  return (
    <HoverInfo
      width={240}
      trigger={
        <span aria-label={t("OG: the first token launched with this name")} className="inline-flex h-[22px] items-center rounded-[6px] bg-gold px-2 font-mono text-[10.5px] font-semibold tracking-[0.12em] text-bg">
          OG
        </span>
      }
    >
      <span className="block font-medium text-ink">{t("The first token launched with this name.")}</span>
      <span className="mt-1 block text-muted">{later === 1 ? t("One later token uses the same name.") : t("{n} later tokens use the same name.", { n: later })}</span>
    </HoverInfo>
  );
}

function PlatformBadge() {
  const t = useT();
  return (
    <HoverInfo
      width={260}
      trigger={
        <span
          aria-label={t("Platform token")}
          className="inline-flex h-[22px] items-center gap-1 rounded-[6px] bg-accent px-2 font-mono text-[10.5px] font-semibold tracking-[0.12em] text-bg uppercase"
        >
          <LogoMark size={14} still mono />
          {t("Platform token")}
        </span>
      }
    >
      <span className="block font-medium text-ink">{t("{brand}'s own token.", { brand: BRAND })}</span>
      <span className="mt-1 block text-muted">{t("Launched by the {brand} team on its own launchpad, like any other token here.", { brand: BRAND })}</span>
      <span className="mt-1 block text-muted">{t("Platform fees will be used for buyback and burn.")}</span>
    </HoverInfo>
  );
}

function Fig({ k, v, tone }: { k: ReactNode; v: ReactNode; tone?: string }) {
  return (
    <div className="pb-0.5">
      <div className="text-[11px] text-muted">{k}</div>
      <div className={cx("num text-[13px]", tone ?? "text-ink")}>{v}</div>
    </div>
  );
}

const pct = (x: number) => `${Number(x.toFixed(2))}%`;

/** The launch carries a post-quantum signature: what that says, and the way to check it. */
function QuantumBadge({ tk }: { tk: TokenFull }) {
  const t = useT();
  const both = tk.quantum === 2;
  return (
    <HoverInfo
      width={280}
      trigger={
        <span className="inline-flex h-[22px] items-center gap-1 rounded-full border border-accent/45 bg-accent/10 pr-2.5 pl-1.5 text-[11.5px] font-medium text-accent">
          <ShieldIcon className="size-3.5" />
          {t("Quantum-signed")}
        </span>
      }
    >
      <span className="block font-medium text-ink">{both ? t("Signed by {brand} and by its creator's own quantum key.", { brand: BRAND }) : t("This launch was signed by {brand} with ML-DSA-65.", { brand: BRAND })}</span>
      <span className="mt-1 block text-muted">{t("The signature is kept with the token and covers its name, creator, pair and image: a copy of it does not pass the check.")}</span>
      <Link to={`/quantum?token=${tk.address}`} className="mt-2 block font-medium text-accent hover:underline">
        {t("Check it yourself")} →
      </Link>
    </HoverInfo>
  );
}

/** Whether the creator's fees go to the vault both launch signatures name. */
const inVault = (tk: TokenFull) => !!tk.vault && tk.vault === tk.creator_fee_recipient;

/** A Quantum Launch: signed by the creator's own key as well, with the creator's fees going to that key's vault. */
function QuantumLaunchBadge({ tk }: { tk: TokenFull }) {
  const t = useT();
  const facts = [
    t("Signed by {brand} with ML-DSA-65.", { brand: BRAND }),
    t("Signed by its creator's own quantum key."),
    t("The creator's fees go to vault {a}, which opens with that key and not with the wallet.", { a: shortAddr(tk.vault!) }),
  ];
  return (
    <HoverInfo
      width={300}
      trigger={
        <span className="inline-flex h-[22px] items-center gap-1 rounded-full bg-accent pr-2.5 pl-1.5 text-[11.5px] font-semibold whitespace-nowrap text-bg">
          <ShieldIcon className="size-3.5" />
          Quantum Launch
        </span>
      }
    >
      <span className="block space-y-1.5">
        {facts.map((x) => (
          <span key={x} className="flex gap-2 text-ink">
            <i className="mt-[6px] size-1.5 shrink-0 rounded-[1.5px] bg-accent" />
            {x}
          </span>
        ))}
      </span>
      <span className="mt-2 block border-t border-line pt-2 text-muted">{t("It proves who launched the token and where the fees go. It says nothing about the price.")}</span>
      <Link to={`/quantum?token=${tk.address}`} className="mt-2 block font-medium text-accent hover:underline">
        {t("Check it yourself")} →
      </Link>
    </HoverInfo>
  );
}

/** The creator has a quantum key and this launch does not carry its signature: whoever launched it had the wallet, and
 *  perhaps only the wallet. */
function MissingKeyBadge({ tk }: { tk: TokenFull }) {
  const t = useT();
  return (
    <HoverInfo
      width={290}
      trigger={
        <span className="inline-flex h-[22px] items-center gap-1 rounded-full border border-warn/50 bg-warn/10 px-2.5 text-[11.5px] font-medium text-warn">{t("Not signed by the creator's key")}</span>
      }
    >
      <span className="block font-medium text-ink">{t("The creator's wallet has a quantum key, but this launch was not signed with it.")}</span>
      <span className="mt-1 block text-muted">{t("It may be the creator who skipped it, or someone who got hold of the wallet. Ask the creator before you buy.")}</span>
      <Link to={`/quantum?token=${tk.address}`} className="mt-2 block font-medium text-accent hover:underline">
        {t("Check it yourself")} →
      </Link>
    </HoverInfo>
  );
}

/** A small living flame for the burned share: three flickering layers and embers rising off it (styles/index.css). */
function BurnFlame() {
  const id = useId().replace(/:/g, "");
  return (
    <span className="xl-flame" aria-hidden>
      <svg viewBox="0 0 24 30">
        <defs>
          <linearGradient id={`fo${id}`} x1="0" y1="1" x2="0" y2="0">
            <stop offset="0" stopColor="#ff3d2e" />
            <stop offset="0.55" stopColor="#ff7a1a" />
            <stop offset="1" stopColor="#ffb02e" stopOpacity="0.9" />
          </linearGradient>
          <linearGradient id={`fm${id}`} x1="0" y1="1" x2="0" y2="0">
            <stop offset="0" stopColor="#ff8a1f" />
            <stop offset="1" stopColor="#ffd23f" />
          </linearGradient>
        </defs>
        <path className="f-outer" fill={`url(#fo${id})`} d="M12 1c1 5 7 8.2 7 16a7 7 0 0 1-14 0c0-3 1.5-5 3-6.5.1 2.4 1.1 4 2.5 4C10 10 11 5 12 1Z" />
        <path className="f-mid" fill={`url(#fm${id})`} d="M12 9c.6 3 4.5 5 4.5 9.5a4.5 4.5 0 0 1-9 0c0-2 1-3.4 2.2-4.4.1 1.6.9 2.6 2 2.6-.4-2.6.1-5.4.3-7.7Z" />
        <path className="f-core" fill="#fff3c4" d="M12 16c.4 1.6 2.4 2.8 2.4 5a2.4 2.4 0 0 1-4.8 0c0-1.5.9-2.4 1.6-3 .2.9.6 1.4 1 1.4-.2-1.2-.4-2.3-.2-3.4Z" />
      </svg>
      <i className="ember" />
      <i className="ember" />
      <i className="ember" />
    </span>
  );
}

function Burned({ tk }: { tk: TokenFull }) {
  const t = useT();
  const money = useMoney();
  const sym = cleanSymbol(tk.symbol);
  const burned = tk.burned ?? 0;
  const supply = tk.total_supply || 1e9;
  const share = shareStr((burned / supply) * 100);
  const rows: [string, string][] = [
    [t("Burned"), `${num(burned)} ${sym}`],
    [t("Share of supply"), share],
    [t("Worth now"), money(burned * tk.price)],
  ];
  return (
    <HoverInfo
      width={252}
      trigger={
        <span className="num inline-flex items-center gap-1.5 text-[12px] whitespace-nowrap text-warn underline decoration-dotted underline-offset-2">
          <BurnFlame /> {share}
        </span>
      }
    >
      <span className="label mb-2 block text-[10px]">{t("Burned for good")}</span>
      <span className="block space-y-1.5">
        {rows.map(([k, v]) => (
          <span key={k} className="flex justify-between gap-3">
            <span className="text-muted">{k}</span>
            <span className="num text-right">{v}</span>
          </span>
        ))}
      </span>
      <span className="mt-2.5 block border-t border-line pt-2.5 leading-relaxed text-muted">{t("Market cap counts the whole supply, burned tokens included.")}</span>
      <span className="mt-2 block leading-relaxed text-muted">{tk.kind === "tax" ? t("Part of this token's tax is burned, so the supply only goes down.") : t("Most of the fees taken in the token itself are burned, so the supply only goes down.")}</span>
    </HoverInfo>
  );
}

/** What a trade costs and where it goes: the pool's fee and the creator's part of it, or a dividend token's tax. */
function Fees({ tk }: { tk: TokenFull }) {
  const t = useT();
  const [buy, sell] = feeOf(tk);
  const pair = tokenQuote(tk);
  const row = (k: string, v: string, top?: boolean) => (
    <span className={cx("flex justify-between gap-3", top && "border-t border-line pt-1.5")}>
      <span className="text-muted">{k}</span>
      <span className="num">{v}</span>
    </span>
  );
  const share = tk.creator_share_bps / 100;
  return (
    <HoverInfo
      align="right"
      width={268}
      trigger={
        <span className="block pb-0.5 text-left">
          <span className="block text-[11px] text-muted underline decoration-dotted underline-offset-2">{t("Fee")}</span>
          <span className="num block text-[13px] text-ink">{buy === sell ? pct(buy) : `${pct(buy)} / ${pct(sell)}`}</span>
        </span>
      }
    >
      {tk.tax ? (
        <>
          <span className="block space-y-1.5">
            {row(t("Tax on a buy"), pct(tk.tax.buy_bps / 100))}
            {row(t("Tax on a sell"), pct(tk.tax.sell_bps / 100))}
            {row(tk.graduated ? t("Pool fee") : t("Curve fee"), pct(tk.graduated ? 0.3 : tk.tax.curve_fee_bps / 100))}
            {row(t("Buy and sell back"), pct(buy + sell), true)}
          </span>
          <span className="mt-2.5 block space-y-1.5 border-t border-line pt-2.5">
            <span className="label block text-[10px]">{t("Where the tax goes")}</span>
            {row(t("Dividends in {s}", { s: pair.symbol }), pct(tk.tax.dividend_bps / 100))}
            {tk.tax.creator_bps > 0 && row(t("Creator"), pct(tk.tax.creator_bps / 100))}
            {tk.tax.burn_bps > 0 && row(t("Burn"), pct(tk.tax.burn_bps / 100))}
          </span>
          <span className="mt-2.5 block border-t border-line pt-2.5 text-muted">
            {tk.tax.burn_bps > 0 && !tk.graduated ? t("Set at launch, for good. Burning starts when the pool opens.") : t("Set at launch, for good: nobody can change these rates.")}
          </span>
        </>
      ) : (
        <>
          <span className="block space-y-1.5">
            {row(t("Pool fee"), pct(buy))}
            {row(t("To the creator"), pct(share))}
            {row(t("To the platform"), pct(100 - share))}
          </span>
          <span className="mt-2.5 block border-t border-line pt-2.5 text-muted">
            {t("Buys pay the fee in {s}, sells pay it in the token, and {p}% of what is paid in the token is burned. The shares were fixed at launch.", { s: pair.symbol, p: share })}
          </span>
          <Link to={`/token/${tk.address}/fees`} className="mt-2 block font-medium hover:underline">
            {t("Creator fees")} →
          </Link>
        </>
      )}
    </HoverInfo>
  );
}

/** Whose wallet gets this token's creator fees. Opens the fee page. */
function FeesTo({ tk }: { tk: TokenFull }) {
  const t = useT();
  const to = tk.creator_fee_recipient;
  const vault = inVault(tk);
  const { data: rp } = useProfile(vault ? undefined : to);
  return (
    <Link
      to={`/token/${tk.address}/fees`}
      title={t("Who gets this token's creator fees. Opens the fee page.")}
      className="inline-flex max-w-full min-w-0 flex-wrap items-center gap-x-1.5 rounded-[6px] border border-line px-2 py-0.5 hover:border-line-2 hover:text-ink"
    >
      <span className="shrink-0">{t("Fees to")}</span>
      {vault ? <ShieldIcon className="size-3.5 shrink-0 text-accent" /> : <Avatar src={rp?.avatar} address={to} size={16} />}
      <span className={cx("min-w-0 truncate", (vault || !rp?.name) && "hex")}>{(!vault && rp?.name) || shortAddr(to)}</span>
      {vault ? <span className="shrink-0 text-accent">{t("the creator's vault")}</span> : to !== tk.creator && <span className="shrink-0 text-warn">{t("not the creator")}</span>}
      <span className="shrink-0">→</span>
    </Link>
  );
}

export function TokenHeader({ tk }: { tk: TokenFull }) {
  const t = useT();
  const money = useMoney();
  const coinUsd = useCoinUsd();
  const { data: cp } = useProfile(tk.creator);
  const creator = cp ?? tk.creator_profile ?? null;
  const [share, setShare] = useState(false);
  const sym = cleanSymbol(tk.symbol);
  const quote = tokenQuote(tk);
  const links = [
    safeUrl(tk.website) && [t("Website"), safeUrl(tk.website)],
    socialUrl(tk.twitter, "https://x.com/") && ["X", socialUrl(tk.twitter, "https://x.com/")],
    socialUrl(tk.telegram, "https://t.me/") && [t("Telegram"), socialUrl(tk.telegram, "https://t.me/")],
    [t("Explorer"), explorerUrl.token(tk.address)],
  ].filter(Boolean) as [string, string][];
  const liquidity = tk.venue === "v2" ? tk.dex_eth : tk.real_eth;
  const price = coinUsd > 0 ? `$${fmtPrice(tk.price * coinUsd)}` : `${fmtPrice(tk.price)} ${NETWORK.symbol}`;
  const p = progressOf(tk);
  return (
    // above the chart that follows: the popovers hang down over it
    <div className="panel frame z-20 flex flex-wrap items-center justify-between gap-x-6 gap-y-5 p-4">
      <div className="flex max-w-[760px] min-w-0 items-start gap-3.5 sm:items-center">
        <ZoomImage tk={tk} />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 translate="no" className="display truncate text-[clamp(24px,3vw,32px)]">
              {sym}
            </h1>
            <span className="truncate text-[14px] text-muted">{tk.name}</span>
            <span
              translate="no"
              title={t("Trades against {sym}", { sym: quote.symbol })}
              className="inline-flex h-[22px] items-center gap-1.5 rounded-full border border-line pr-2 pl-0.5 text-[11.5px] text-ink"
            >
              <QuoteIcon quote={quote} className="size-[18px]" />
              {sym} / {quote.symbol}
            </span>
            <StateBadge graduated={tk.graduated} venue={tk.venue} />
            {!tk.graduated && <span className="num text-[11.5px] text-accent">{(p * 100).toFixed(1)}%</span>}
            {tk.kind === "tax" && <Badge tone="accent">{t("Dividends")}</Badge>}
            {inVault(tk) ? <QuantumLaunchBadge tk={tk} /> : !!tk.quantum && <QuantumBadge tk={tk} />}
            {tk.key_expected && tk.quantum !== 2 && <MissingKeyBadge tk={tk} />}
            {tk.address === PLATFORM_TOKEN && <PlatformBadge />}
            {tk.og && <OgBadge later={Math.max(1, (tk.same_name ?? 2) - 1)} />}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[12.5px] text-muted">
            <Copy text={tk.address} />
            <span className="inline-flex items-center gap-1.5">
              {t("by")} <Who address={tk.creator} name={creator?.name} avatar={creator?.avatar} size={18} className="font-medium text-ink" />
              <span className="text-subtle">·</span>
              <Ago ts={tk.created_at} />
            </span>
            {links.map(([k, href]) => (
              <a key={k} href={href} target="_blank" rel="noreferrer" className="rounded-[6px] border border-line px-2 py-0.5 hover:border-line-2 hover:text-ink">
                {k} ↗
              </a>
            ))}
            {!!tk.creator_fee_recipient && <FeesTo tk={tk} />}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-5">
        <div className="flex items-end gap-3">
          <div>
            <div className="label">{t("Market cap")}</div>
            <div className="display num mt-1 text-[24px] leading-none sm:text-[26px]">{money(tk.mcap)}</div>
            {(tk.burned ?? 0) > 0 && (
              <div className="mt-1">
                <Burned tk={tk} />
              </div>
            )}
          </div>
          <Fig k={t("Price")} v={price} />
        </div>
        {typeof liquidity === "number" && isFinite(liquidity) && <Fig k={t("Liquidity")} v={money(liquidity)} />}
        <Fig k={t("24h volume")} v={money(tk.volume24h ?? 0)} />
        <Fig k={t("Holders")} v={(tk.holders ?? 0).toLocaleString("en-US")} />
        <Fig k={period("24h")} v={<Delta value={tk.change24h} />} />
        <Fees tk={tk} />
        <button
          type="button"
          onClick={() => setShare(true)}
          className="inline-flex h-8 items-center gap-1.5 self-center rounded-full bg-ink px-3.5 text-[12.5px] font-semibold text-bg transition hover:opacity-90"
        >
          ↗ {t("Share")}
        </button>
      </div>
      <ShareDialog open={share} onClose={() => setShare(false)} title={t("Share {s}", { s: sym })} text={tokenShareText(t, tk, money)} url={tokenUrl(tk.address)} />
    </div>
  );
}
