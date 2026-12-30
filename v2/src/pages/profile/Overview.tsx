import { cx, Skeleton } from "@/components/ui";
import { useMoney } from "@/lib/api";
import { fmtInt, period } from "@/lib/format";
import { useT } from "@/lib/i18n";
import type { User } from "@/lib/types";
import { pnlTone, signedMoney } from "../leaders/Podium";
import { PnlChart } from "./PnlChart";

/** Portfolio value, the PnL split, and the PnL curve. */
export function Overview({ address, user, loading }: { address: string; user: User | undefined; loading: boolean }) {
  const t = useT();
  const money = useMoney();
  const s = user?.stats;
  const value = s?.portfolioValue ?? user?.holdings.reduce((a, h) => a + h.value, 0) ?? 0;
  const base = s ? s.portfolioValue - s.change24h : 0;
  const tiles: [string, string, string][] = [
    [t("Realized PnL"), s ? signedMoney(money, s.realized) : "—", s ? pnlTone(s.realized) : ""],
    [t("Unrealized PnL"), s ? signedMoney(money, s.unrealized) : "—", s ? pnlTone(s.unrealized) : ""],
    [t("Bought"), s ? money(s.bought) : "—", ""],
    [t("Trades"), s ? `${fmtInt(s.trades)}${s.winRate !== null ? ` · ${t("{p}% win", { p: s.winRate.toFixed(0) })}` : ""}` : "—", ""],
  ];
  return (
    <section className="panel p-5 sm:p-6">
      <div className="label">{t("Portfolio value")}</div>
      {loading ? (
        <Skeleton className="mt-2 h-10 w-52" />
      ) : (
        <div className="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="display num text-[34px] leading-none">{money(value)}</span>
          {s && (
            <span className={cx("num text-[13px]", pnlTone(s.change24h))}>
              {signedMoney(money, s.change24h)}
              {base > 0 && ` (${((s.change24h / base) * 100).toFixed(1)}%)`} · {period("24h")}
            </span>
          )}
        </div>
      )}
      <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {tiles.map(([k, v, tone]) => (
          <div key={k} className="min-w-0 rounded-[10px] border border-line bg-panel-2 px-3 py-3 sm:px-3.5">
            <div className="label truncate text-[9.5px] max-sm:tracking-[0.05em]">{k}</div>
            {loading ? <Skeleton className="mt-1.5 h-5 w-20" /> : <div className={cx("num mt-1 text-[14px] leading-tight font-medium sm:text-[15px]", tone)}>{v}</div>}
          </div>
        ))}
      </div>
      <div className="rule-dash my-6" />
      <PnlChart address={address} />
    </section>
  );
}
