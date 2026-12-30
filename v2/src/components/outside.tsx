import type { ReactNode } from "react";
import { Link } from "react-router";
import { Avatar, cx } from "@/components/ui";
import { useCoinUsd } from "@/lib/api";
import { ago, fmtNum, fmtUsd, shortAddr } from "@/lib/format";
import { useI18n, useT, type T } from "@/lib/i18n";
import type { OutsideCall } from "@/lib/types";

// Calls made on other sites (pump.fun, GMGN), as the chart, the Calls tab and the calls page show them. Every place
// that shows one names its source: pump.fun's terms ask for it, and readers should know whose words they are.

type Source = OutsideCall["source"];

/** Their colours, for the icon, the chart's badge and the card's edge. */
export const SOURCE_COLOR: Record<Source, string> = { pump: "#5fcb88", gmgn: "#8b5cf6" };
export const SOURCE_NAME: Record<Source, string> = { pump: "pump.fun", gmgn: "GMGN" };
export const sourceCredit = (t: T, s: Source) => t("Data from {site}", { site: SOURCE_NAME[s] });

/** GMGN's own logo (the picture of github.com/GMGNAI, without its empty edges). */
export const GMGN_LOGO = "/brand/gmgn.png";

/** Where a call is from: a two-coloured pill for pump.fun, a hint rather than its logo, and GMGN's logo. */
export function SourceIcon({ source, className = "size-3.5" }: { source: Source; className?: string }) {
  return source === "pump" ? (
    <svg viewBox="0 0 24 24" className={cx("shrink-0", className)} aria-hidden>
      <g transform="rotate(-45 12 12)">
        <rect x="1.5" y="6.5" width="21" height="11" rx="5.5" fill="#f8f9f8" />
        <path d="M12 6.5H7a5.5 5.5 0 0 0 0 11h5Z" fill={SOURCE_COLOR.pump} />
      </g>
    </svg>
  ) : (
    <img src={GMGN_LOGO} alt="" className={cx("shrink-0 scale-[1.2] rounded-full", className)} aria-hidden />
  );
}

/** What the caller wrote; under a text in another script, its English translation for those who don't read Chinese. */
export function OutsideText({ c, className }: { c: OutsideCall; className?: string }) {
  const { t, lang } = useI18n();
  if (!c.text) return null;
  return (
    <>
      <p className={cx("break-words whitespace-pre-line", className)}>{c.text}</p>
      {c.en && lang !== "zh" && (
        <p className="mt-0.5 text-[12.5px] leading-snug break-words whitespace-pre-line text-muted" title={t("Translated by {site}", { site: SOURCE_NAME[c.source] })}>
          {c.en}
        </p>
      )}
    </>
  );
}

/** Market cap now over market cap at the call, in percent. */
export function useSince() {
  const usd = useCoinUsd();
  return (c: Pick<OutsideCall, "mcap">, mcapOkb: number) => (c.mcap > 0 && usd > 0 && mcapOkb > 0 ? ((mcapOkb * usd) / c.mcap - 1) * 100 : null);
}

/** Where a caller's name leads: their X account, or the wallet's page here when the source names the wallet. */
export function CallerLink({ c, className, children }: { c: OutsideCall; className?: string; children: ReactNode }) {
  const t = useT();
  if (c.wallet)
    return (
      <Link to={`/profile/${c.wallet}`} className={className} title={t("Open profile")}>
        {children}
      </Link>
    );
  if (c.x)
    return (
      <a href={`https://x.com/${encodeURIComponent(c.x)}`} target="_blank" rel="noreferrer nofollow" className={className} title={`@${c.x} · X`}>
        {children}
      </a>
    );
  return <span className={cx(className, "hover:no-underline")}>{children}</span>;
}

export const callerName = (t: T, c: OutsideCall) => c.name || (c.wallet ? shortAddr(c.wallet) : t("Someone on {site}", { site: SOURCE_NAME[c.source] }));

/** GMGN's pictures come from its own server, which is not told what page they are shown on. */
export const CallerAvatar = ({ c, size }: { c: OutsideCall; size: number }) => <Avatar src={c.avatar} address={c.wallet || c.name || c.id} size={size} noReferrer />;

export function CallerTag({ c }: { c: OutsideCall }) {
  const t = useT();
  const chip = "label shrink-0 rounded-[5px] border border-line-2 px-1.5 py-px text-[9px] text-muted";
  return (
    <>
      {c.tag && <span className={chip}>{c.tag === "kol" ? "KOL" : c.tag === "group" ? t("Group") : t("Verified")}</span>}
      {c.more && (
        <span className={chip} title={t("Added later under their own call")}>
          {t("Follow-up")}
        </span>
      )}
    </>
  );
}

/** "called at $36.9K", "+12% since", "best ×4.9", "holds $592": the figures under a call. */
export function OutsideFigures({ c, since }: { c: OutsideCall; since: number | null }) {
  const t = useT();
  const chip = "num rounded-[5px] px-1.5 py-0.5";
  return (
    <>
      {c.mcap > 0 && <span className={cx(chip, "border border-line text-muted")}>{t("called at {m}", { m: fmtUsd(c.mcap) })}</span>}
      {since !== null && (
        <span className={cx(chip, since >= 0 ? "bg-accent-soft text-up" : "bg-down/10 text-down")}>{t("{p} since", { p: `${since > 0 ? "+" : ""}${Math.abs(since) >= 100 ? Math.round(since).toLocaleString("en-US") : since.toFixed(1)}%` })}</span>
      )}
      {c.peak !== null && c.peak > 1.005 && <span className={cx(chip, "bg-gold-soft text-gold")}>{t("best ×{n}", { n: fmtNum(c.peak) })}</span>}
      {c.holding !== null && <span className={cx(chip, "border border-line text-muted")}>{c.holding >= 0.5 ? t("holds {m}", { m: fmtUsd(c.holding) }) : t("holds none")}</span>}
    </>
  );
}

/** One of these calls in a list. `mcap` is the token's market cap now, in OKB; `token` goes under the text. */
export function OutsideRow({ c, mcap, token, className }: { c: OutsideCall; mcap: number; token?: ReactNode; className?: string }) {
  const t = useT();
  const since = useSince();
  return (
    <div className={cx("flex gap-3", className)}>
      <CallerLink c={c} className="shrink-0">
        <CallerAvatar c={c} size={36} />
      </CallerLink>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px]">
          <CallerLink c={c} className="min-w-0 truncate font-semibold hover:underline">
            {callerName(t, c)}
          </CallerLink>
          <CallerTag c={c} />
          <span className="text-subtle">·</span>
          <span className="text-muted">{ago(c.ts)}</span>
          <span className="ml-auto inline-flex shrink-0 items-center gap-1.5 text-[11.5px] text-muted" title={sourceCredit(t, c.source)}>
            <SourceIcon source={c.source} /> {SOURCE_NAME[c.source]}
          </span>
        </div>
        <OutsideText c={c} className="mt-1 text-[14.5px] leading-snug" />
        {token}
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11.5px]">
          <OutsideFigures c={c} since={since(c, mcap)} />
          {!!c.likes && <span className="num ml-auto text-muted">♥ {c.likes}</span>}
        </div>
      </div>
    </div>
  );
}
