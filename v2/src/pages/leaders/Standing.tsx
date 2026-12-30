import { Link } from "react-router";
import { Button, cx, Skeleton } from "@/components/ui";
import { requestConnect } from "@/components/wallet";
import { useMoney, useProfile } from "@/lib/api";
import { fmtInt } from "@/lib/format";
import { useT } from "@/lib/i18n";
import type { TraderWindow } from "@/lib/types";
import { Name, PersonAvatar } from "../profile/Name";
import { profileHref } from "../profile/links";
import { useTraderRank, type LeaderSort } from "./api";
import { pnlTone, signedMoney } from "./Podium";
import { RankMark, rankColor, rankTitle, windowSpan } from "./RankMark";

/** The connected wallet's own place in the current window and sort. */
export function Standing({ address, window, sort }: { address?: string; window: TraderWindow; sort: LeaderSort }) {
  const t = useT();
  const money = useMoney();
  const { data: profile } = useProfile(address);
  const { data: rank, isLoading, isError } = useTraderRank(address, window, sort);
  const span = windowSpan(t, window);

  if (!address)
    return (
      <div className="panel flex flex-wrap items-center gap-4 px-4 py-3.5 sm:px-5">
        <RankMark rank={null} size={40} />
        <div className="min-w-0 flex-1">
          <div className="label">{t("Your standing")}</div>
          <div className="text-[14px] text-muted">{t("Connect a wallet to see where you stand.")}</div>
        </div>
        <Button size="sm" variant="outline" onClick={requestConnect}>
          {t("Connect")}
        </Button>
      </div>
    );

  const r = rank?.rank ?? null;
  return (
    <Link
      to={profileHref(address)}
      className="panel group flex flex-wrap items-center gap-x-5 gap-y-3 px-4 py-3.5 transition hover:border-line-2 sm:px-5"
      style={r ? { background: `linear-gradient(90deg, color-mix(in oklab, ${rankColor(r)} 10%, transparent), transparent 55%), var(--panel)` } : undefined}
    >
      <span className="flex min-w-0 flex-1 items-center gap-3">
        <PersonAvatar address={address} profile={profile} size={38} />
        <span className="min-w-0">
          <span className="label block">{t("Your standing")}</span>
          <Name address={address} profile={profile} className="text-[15px] font-semibold group-hover:text-accent" />
        </span>
      </span>
      {isLoading ? (
        <Skeleton className="h-10 w-48" />
      ) : isError ? (
        <span className="text-[13px] text-muted">{t("Couldn't load your rank. Retrying…")}</span>
      ) : (
        <span className="flex items-center gap-3">
          {r ? (
            <>
              <RankMark rank={r} size={42} />
              <span>
                <span className="display num block text-[24px] leading-none">#{fmtInt(r)}</span>
                <span className="mt-1 block text-[12px] text-muted">
                  <span style={{ color: rankColor(r) }}>{rankTitle(t, r)}</span> · {t("of {n} {span}", { n: fmtInt(rank?.total ?? 0), span })}
                </span>
              </span>
            </>
          ) : (
            <span className="text-[13px] text-muted">{t("No trades {when}", { when: span })}</span>
          )}
        </span>
      )}
      {r ? (
        <span className={cx("num w-full text-right text-[17px] font-medium sm:w-32", sort === "pnl" ? pnlTone(rank!.pnl) : "text-ink")}>
          {sort === "pnl" ? signedMoney(money, rank!.pnl) : money(rank!.volume)}
        </span>
      ) : null}
    </Link>
  );
}
