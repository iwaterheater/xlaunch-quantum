import { useState } from "react";
import { Link, useParams } from "react-router";
import { cleanSymbol } from "@/components/token";
import { Badge, Button, ButtonLink, Copy, cx, Empty, Eyebrow, Skeleton, TokenImage, Who } from "@/components/ui";
import { explorerUrl, NETWORK } from "@/config/network";
import { V3_FEE_BPS } from "@/config/contracts";
import { ApiError, useFeeClaims, useMoney, useProfile } from "@/lib/api";
import { isAddress } from "@/lib/chain/address";
import { dateTime, fmtCoin, fmtNum, fullDateTime, shortAddr } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { tokenQuote } from "@/lib/quote";
import { errMessage } from "@/lib/session";
import { useTitle } from "@/lib/title";
import type { FeeClaim } from "@/lib/types";
import { useTokenFull } from "@/pages/token/api";
import { ClaimFees } from "@/pages/token/Claim";
import type { TokenFull } from "@/pages/token/types";
import { Ago } from "@/pages/token/ui";

// /token/:address/fees: what the token's creator has earned, what was collected and when, and the claim button for the
// fee wallet. A dividend token pays its creator inside every trade: its page says how much, and there is no list.

const PAGE = 50;

export default function TokenFees() {
  const t = useT();
  const { address = "" } = useParams();
  const a = address.toLowerCase();
  const valid = isAddress(a);
  const { data: tk, isLoading, error, refetch } = useTokenFull(valid ? a : undefined);
  useTitle(tk ? t("{s} creator fees", { s: cleanSymbol(tk.symbol) }) : t("Creator fees"));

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
  return <FeesPage tk={tk} key={a} />;
}

function PageSkeleton() {
  return (
    <div className="mx-auto max-w-[920px] space-y-5 pb-12" aria-busy="true">
      <Skeleton className="h-4 w-24" />
      <div className="flex items-center gap-4">
        <Skeleton className="size-16 rounded-[14px]" />
        <div className="space-y-2">
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-4 w-56" />
        </div>
      </div>
      <Skeleton className="h-10 w-72" />
      <Skeleton className="h-[104px]" />
      <Skeleton className="h-[320px]" />
    </div>
  );
}

/** A wallet with its profile name and avatar, linking to the profile. */
function Wallet({ address }: { address: string }) {
  const { data: p } = useProfile(address);
  return <Who address={address} name={p?.name} avatar={p?.avatar} size={18} className="font-medium text-ink" />;
}

function FeesPage({ tk }: { tk: TokenFull }) {
  const t = useT();
  const money = useMoney();
  const a = tk.address.toLowerCase();
  const fees = useFeeClaims(a);
  const [shown, setShown] = useState(PAGE);
  const sym = cleanSymbol(tk.symbol);
  const recipient = tk.creator_fee_recipient?.toLowerCase() || "";
  const creator = tk.creator.toLowerCase();
  const vault = !!recipient && recipient === tk.vault;
  const claims = fees.data?.claims ?? [];
  const auto = tk.kind === "tax";
  const share = auto ? (tk.tax?.creator_bps ?? 0) : tk.creator_share_bps;
  const href = `/token/${a}`;
  const pair = tokenQuote(tk);

  const figs: { k: string; v?: number; native?: number; tone?: string }[] = [
    { k: t("Earned"), v: fees.data?.earned, native: fees.data?.earned_native },
    { k: auto ? t("Paid out") : t("Claimed"), v: fees.data?.claimed, native: fees.data?.claimed_native },
    { k: t("Not claimed yet"), v: fees.data?.unclaimed, native: fees.data?.unclaimed_native, tone: (fees.data?.unclaimed_native ?? 0) > 0 ? "text-accent" : undefined },
  ];

  return (
    <div className="mx-auto max-w-[920px] space-y-5 pb-12">
      <Link to={href} className="inline-block text-[13px] text-muted hover:text-ink">
        ← <span translate="no">{tk.name}</span>
      </Link>

      <div className="flex min-w-0 items-center gap-4">
        <Link to={href} aria-label={tk.name} className="shrink-0 transition hover:opacity-85">
          <TokenImage src={tk.image} address={tk.address} size={64} rounded="rounded-[14px]" />
        </Link>
        <div className="min-w-0">
          <Link to={href} translate="no" className="inline-flex max-w-full items-baseline gap-2 hover:underline">
            <span className="display shrink-0 text-[24px]">{sym}</span>
            <span className="truncate text-[14px] text-muted">{tk.name}</span>
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
            <Copy text={tk.address} />
            <Link to={href} className="rounded-[6px] border border-line px-2 py-0.5 hover:border-line-2 hover:text-ink">
              {t("View token")} →
            </Link>
          </div>
        </div>
      </div>

      <header>
        <Eyebrow>{t("For the creator")}</Eyebrow>
        <h1 className="display mt-3 text-[clamp(28px,4vw,40px)]">{t("Creator fees")}</h1>
        <p className="mt-2 max-w-[640px] text-[14px] leading-relaxed text-muted">
          {!share
            ? t("{s} pays its creator nothing.", { s: sym })
            : auto
              ? t("Every buy pays a {b}% tax to the token itself, every sell {x}%. The platform takes its cut first, and {c}% of the rest goes to the creator inside the trade.", {
                  b: fmtNum((tk.tax?.buy_bps ?? 0) / 100),
                  x: fmtNum((tk.tax?.sell_bps ?? 0) / 100),
                  c: fmtNum(share / 100),
                })
              : t("Every trade pays the pool's {f}% fee. {c}% of what buys pay belongs to the creator, in {q}. Sells pay in {s}, and the same share of that is burned.", {
                  f: V3_FEE_BPS / 100,
                  c: fmtNum(share / 100),
                  q: pair.symbol,
                  s: sym,
                })}
        </p>
      </header>

      <section className="panel frame grid grid-cols-2 md:grid-cols-4" aria-busy={fees.isLoading}>
        {figs.map((f, i) => (
          <div key={f.k} className={cx("min-w-0 px-4 py-3.5 sm:px-5", i % 2 === 1 && "border-l border-line", i >= 2 && "border-t border-line md:border-t-0", i === 2 && "md:border-l")}>
            <div className="label text-[10px]">{f.k}</div>
            {fees.isLoading ? (
              <Skeleton className="mt-2 h-5 w-24" />
            ) : (
              <>
                <div className={cx("num mt-1.5 truncate text-[17px]", f.tone ?? "text-ink")}>
                  {f.native === undefined ? "—" : fmtCoin(f.native, pair.symbol)}
                </div>
                <div className="num truncate text-[12px] text-muted">{f.v === undefined ? "—" : money(f.v)}</div>
              </>
            )}
          </div>
        ))}
        <div className="min-w-0 border-t border-l border-line px-4 py-3.5 sm:px-5 md:border-t-0">
          <div className="label text-[10px]">{t("Claims")}</div>
          {fees.isLoading ? (
            <Skeleton className="mt-2 h-5 w-16" />
          ) : (
            <>
              <div className="num mt-1.5 text-[17px] text-ink">{!fees.data || auto ? "—" : fees.data.count.toLocaleString("en-US")}</div>
              <div className="truncate text-[12px] text-muted">
                {auto ? (
                  t("Paid with every trade")
                ) : claims[0] ? (
                  <>
                    <span className="hidden sm:inline">{t("Last claimed")}</span> <Ago ts={claims[0].ts} suffix />
                  </>
                ) : fees.data ? (
                  t("Never claimed")
                ) : (
                  "—"
                )}
              </div>
            </>
          )}
        </div>
      </section>

      {recipient && share > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[12px] border border-line px-4 py-3 text-[13px]">
          <span className="label text-[10px]">{t("Fee wallet")}</span>
          {vault ? <Copy text={recipient}>{shortAddr(recipient, 8, 6)}</Copy> : <Wallet address={recipient} />}
          <Badge tone={vault ? "accent" : recipient === creator ? "muted" : "gold"}>{vault ? t("The creator's quantum vault") : recipient === creator ? t("Creator's own wallet") : t("Set by the creator")}</Badge>
          {recipient !== creator && (
            <span className="inline-flex min-w-0 items-center gap-1.5 text-muted">
              {t("Launched by")} <Wallet address={creator} />
            </span>
          )}
        </div>
      )}

      <ClaimFees tk={tk} fees={fees.data} />

      {!auto && (
        <section className="panel overflow-hidden">
          <div className="hidden grid-cols-[28px_1.1fr_1fr_1.1fr_.6fr] gap-x-3 border-b border-line px-5 py-2.5 md:grid">
            <span className="label text-[10px]">#</span>
            <span className="label text-[10px]">{t("Time")}</span>
            <span className="label text-[10px]">{t("Amount")}</span>
            <span className="label text-[10px]">{t("Wallet")}</span>
            <span className="label text-right text-[10px]">{t("Transaction")}</span>
          </div>
          {fees.isLoading ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 5 }, (_, i) => (
                <Skeleton key={i} className="h-12" />
              ))}
            </div>
          ) : fees.isError && !fees.data ? (
            <div className="py-6">
              <Empty
                title={t("Couldn't load the claims")}
                sub={errMessage(fees.error, t)}
                action={
                  <Button variant="outline" size="sm" onClick={() => fees.refetch()}>
                    {t("Try again")}
                  </Button>
                }
              />
            </div>
          ) : claims.length ? (
            <>
              <ul className="divide-y divide-line">
                {claims.slice(0, shown).map((c, i) => (
                  <ClaimRow key={`${c.tx_hash}-${i}`} c={c} n={(fees.data?.count ?? claims.length) - i} pay={pair.symbol} sym={sym} />
                ))}
              </ul>
              {claims.length > shown && (
                <div className="border-t border-line p-3 text-center">
                  <Button variant="ghost" size="sm" onClick={() => setShown((s) => s + PAGE)}>
                    {t("Show {n} more", { n: Math.min(PAGE, claims.length - shown) })}
                  </Button>
                </div>
              )}
            </>
          ) : (
            <div className="py-6">
              <Empty title={t("No claims yet")} sub={t("Nobody has collected this token's fees yet. They wait in its pool.")} />
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function ClaimRow({ c, n, pay, sym }: { c: FeeClaim; n: number; pay: string; sym: string }) {
  const t = useT();
  const money = useMoney();
  return (
    <li className="grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-4 py-3.5 text-[13px] sm:px-5 md:grid-cols-[28px_1.1fr_1fr_1.1fr_.6fr]">
      <span className="num text-subtle">{n}</span>
      <span className="min-w-0">
        <Ago ts={c.ts} suffix className="block whitespace-nowrap text-ink" />
        <span className="num block truncate text-[12px] text-muted" title={fullDateTime(c.ts)}>
          {dateTime(c.ts)}
        </span>
      </span>
      <span className="min-w-0 text-right md:text-left">
        <span className="num block text-ink">{fmtCoin(c.amount_native, pay)}</span>
        <span className="num block text-[12px] text-muted">
          {money(c.amount)}
          {!!c.burned && (
            <span className="block md:inline">
              <span className="hidden md:inline"> · </span>
              {t("{n} {s} burned", { n: fmtNum(c.burned), s: sym })}
            </span>
          )}
        </span>
      </span>
      <span className="col-start-2 flex min-w-0 text-[12.5px] md:col-start-auto">
        <Wallet address={c.to} />
      </span>
      <a
        href={explorerUrl.tx(c.tx_hash)}
        target="_blank"
        rel="noreferrer"
        className="col-start-3 row-start-2 justify-self-end text-[12.5px] text-muted hover:text-ink md:col-start-auto md:row-start-auto"
        aria-label={t("View the transaction on {explorer}", { explorer: NETWORK.name })}
      >
        {t("Tx ↗")}
      </a>
    </li>
  );
}
