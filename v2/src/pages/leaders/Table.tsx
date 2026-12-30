import { Link } from "react-router";
import { cx } from "@/components/ui";
import { useMoney } from "@/lib/api";
import { fmtInt, tradesText } from "@/lib/format";
import { useT } from "@/lib/i18n";
import type { Trader } from "@/lib/types";
import { Name, PersonAvatar } from "../profile/Name";
import { profileHref } from "../profile/links";
import type { LeaderSort } from "./api";
import { pnlTone, signedMoney, YouBadge } from "./Podium";
import { RankCell } from "./RankMark";

const cols = "md:grid-cols-[52px_minmax(0,1.9fr)_1fr_.8fr_1fr_1.1fr]";

export function LeadersHead({ sort }: { sort: LeaderSort }) {
  const t = useT();
  const h = "label text-[10px]";
  return (
    <div className={cx("hidden gap-4 border-b border-line-2 px-3 pb-2.5 md:grid", cols)}>
      <span className={h}>#</span>
      <span className={h}>{t("Leader")}</span>
      <span className={cx(h, "text-right", sort === "volume" && "text-ink")}>{t("Volume")}</span>
      <span className={cx(h, "text-right")}>{t("Trades")}</span>
      <span className={cx(h, "text-right")}>{t("Holdings")}</span>
      <span className={cx(h, "text-right", sort === "pnl" && "text-ink")}>{t("Profit")}</span>
    </div>
  );
}

export function LeaderRow({ r, rank, sort, me, i }: { r: Trader; rank: number; sort: LeaderSort; me?: string; i: number }) {
  const t = useT();
  const money = useMoney();
  const mine = r.trader === me;
  return (
    <Link
      to={profileHref(r.trader)}
      className={cx(
        "rise grid grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-3 border-b border-line px-3 py-3 transition-colors md:gap-4",
        cols,
        mine ? "bg-accent-soft" : "hover:bg-panel-2",
      )}
      style={{ animationDelay: `${Math.min(i, 14) * 25}ms` }}
    >
      <RankCell rank={rank} />
      <span className="flex min-w-0 items-center gap-3">
        <PersonAvatar address={r.trader} profile={r.profile} size={32} />
        <span className="min-w-0">
          <span className="flex min-w-0 items-center gap-2 text-[14px] font-medium">
            <Name address={r.trader} profile={r.profile} />
            {mine && <YouBadge />}
          </span>
          {/* phones: the other figures under the name */}
          <span className="num mt-0.5 block truncate text-[11px] text-muted md:hidden">
            {sort === "pnl" ? t("{v} volume", { v: money(r.volume) }) : t("{v} profit", { v: signedMoney(money, r.pnl) })}
            <span className="hidden sm:inline"> · {tradesText(t, r.trades)}</span>
          </span>
        </span>
      </span>
      <span className={cx("num hidden text-right text-[13.5px] md:block", sort === "volume" ? "font-medium text-ink" : "text-muted")}>{money(r.volume)}</span>
      <span className="num hidden text-right text-[13px] md:block">
        {fmtInt(r.trades)}
        <span className="block text-[11px] text-muted">
          <span className="text-up">{fmtInt(r.buys)}</span> / <span className="text-down">{fmtInt(r.sells)}</span>
        </span>
      </span>
      <span className="num hidden text-right text-[13px] text-muted md:block">{money(r.holdings)}</span>
      <span className={cx("num text-right text-[14px] font-medium", sort === "pnl" ? pnlTone(r.pnl) : "text-ink md:hidden")}>
        {sort === "pnl" ? signedMoney(money, r.pnl) : money(r.volume)}
      </span>
      {sort === "volume" && <span className={cx("num hidden text-right text-[13.5px] md:block", pnlTone(r.pnl))}>{signedMoney(money, r.pnl)}</span>}
    </Link>
  );
}
