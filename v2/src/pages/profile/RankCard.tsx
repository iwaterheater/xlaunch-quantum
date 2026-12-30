import { useState } from "react";
import { Link } from "react-router";
import { cx, Tabs } from "@/components/ui";
import { fmtInt, period } from "@/lib/format";
import { useT } from "@/lib/i18n";
import type { TraderWindow } from "@/lib/types";
import { useTraderRank } from "../leaders/api";
import { RankMark, rankColor, rankTitle, windowSpan } from "../leaders/RankMark";

/** Where this wallet ranks on the leaderboard by profit, today, this week or all time. */
export function RankCard({ address }: { address: string }) {
  const t = useT();
  const [w, setW] = useState<TraderWindow>("7d");
  const { data, isLoading } = useTraderRank(address, w, "pnl");
  const caption = w === "24h" ? t("Today") : w === "7d" ? t("This week") : t("All time");
  const r = data?.rank ?? null;
  const total = data?.total ?? 0;
  return (
    <div className="flex w-full flex-col gap-3 sm:w-auto sm:items-end">
      <Link
        to={`/leaders${w === "7d" ? "" : `?window=${w}`}`}
        title={t("Open the leaderboard")}
        className={cx("panel relative flex items-center gap-4 py-3.5 pr-6 pl-4 transition hover:-translate-y-0.5 hover:border-line-2 sm:min-w-[300px]", isLoading && "opacity-60")}
        style={r ? { background: `radial-gradient(120% 140% at 0% 50%, color-mix(in oklab, ${rankColor(r)} 16%, transparent), transparent 65%), var(--panel)` } : undefined}
      >
        <RankMark rank={r} size={76} />
        <span className="flex min-w-0 flex-col">
          <span className="label text-[10px]">{t("Leaders rank")}</span>
          <span className="display num text-[38px] leading-[1.05]" style={r && r <= 3 ? { color: rankColor(r) } : undefined}>
            {r ? `#${fmtInt(r)}` : "—"}
          </span>
          <span className="text-[12.5px] font-medium" style={r ? { color: rankColor(r) } : undefined}>
            {rankTitle(t, r)}
            <span className="font-normal text-muted"> · {caption}</span>
          </span>
          <span className="mt-0.5 text-[12px] text-muted">
            {r
              ? t("Top {p}% of {n} traders", { p: Math.max(1, Math.ceil((r / Math.max(total, 1)) * 100)), n: fmtInt(total) })
              : data
                ? w === "all"
                  ? t("No trades yet")
                  : t("No trades {when}", { when: windowSpan(t, w) })
                : " "}
          </span>
        </span>
      </Link>
      <Tabs
        size="sm"
        value={w}
        onChange={setW}
        items={(["24h", "7d", "all"] as TraderWindow[]).map((x) => ({ value: x, label: x === "all" ? t("All") : period(x) }))}
      />
    </div>
  );
}
