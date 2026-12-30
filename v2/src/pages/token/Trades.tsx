import { useState } from "react";
import { cleanSymbol } from "@/components/token";
import { Badge, cx, Empty, Skeleton } from "@/components/ui";
import { explorerUrl, NETWORK } from "@/config/network";
import { useCoinUsd, useMoney, useTokenTrades } from "@/lib/api";
import { fmtUsd } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { num } from "./lib";
import { Ident, openTrader } from "./TraderSheet";
import type { TokenFull } from "./types";
import { Ago, SortToggle, thBase } from "./ui";

// The live list of the token's latest trades. Clicking a row opens the trader's sheet.

const GRID = "grid grid-cols-[minmax(84px,.7fr)_1.6fr_.8fr_.9fr_.9fr_.85fr_.95fr_22px] items-center gap-2";

export function TradesTab({ tk }: { tk: TokenFull }) {
  const t = useT();
  const money = useMoney();
  const coinUsd = useCoinUsd();
  const { data, isLoading, isError } = useTokenTrades(tk.address, 100);
  const [newest, setNewest] = useState(true);
  const sym = cleanSymbol(tk.symbol);
  if (isLoading) return <Skeleton className="h-40" />;
  if (isError && !data) return <Empty title={t("Couldn't load trades")} sub={t("Try again in a moment.")} />;
  if (!data?.length) return <Empty title={t("No trades yet. Be the first.")} />;
  const rows = newest ? data : [...data].reverse();
  return (
    <div className="overflow-x-auto rounded-[12px] border border-line">
      <div className="min-w-[720px]">
        <div className={cx(GRID, "bg-panel-2 px-4 py-2.5")}>
          <SortToggle newest={newest} onChange={setNewest} />
          <span className={thBase}>{t("Account")}</span>
          <span className={thBase}>{t("Type")}</span>
          <span className={cx(thBase, "text-right")}>{NETWORK.symbol}</span>
          <span className={cx(thBase, "text-right")}>{t("Value")}</span>
          <span className={cx(thBase, "truncate text-right")}>{sym}</span>
          <span className={cx(thBase, "text-right")}>{t("Mcap")}</span>
          <span />
        </div>
        {rows.map((x) => (
          <div
            key={x.id}
            role="button"
            tabIndex={0}
            onClick={() => openTrader(x.trader, x.profile)}
            onKeyDown={(e) => e.key === "Enter" && openTrader(x.trader, x.profile)}
            className={cx(GRID, "group cursor-pointer border-t border-line px-4 py-2.5 text-[13px] transition-colors hover:bg-panel-2")}
          >
            <Ago ts={x.ts} className="text-[12px] text-subtle" />
            <Ident address={x.trader} profile={x.profile} size={24} className="text-[13px] group-hover:text-accent" />
            <span className="flex items-center gap-1.5">
              <Badge tone={x.is_buy ? "up" : "down"}>{x.is_buy ? t("Buy") : t("Sell")}</Badge>
            </span>
            <span className="num text-right">{num(x.eth)}</span>
            <span className="num text-right text-muted">{coinUsd > 0 ? fmtUsd(x.eth * coinUsd) : "—"}</span>
            <span className="num text-right">{num(x.amount)}</span>
            <span className="num text-right text-muted">{money(x.price * tk.total_supply)}</span>
            <a
              href={explorerUrl.tx(x.tx_hash)}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => e.stopPropagation()}
              aria-label={t("Transaction")}
              className="text-right text-subtle transition-colors group-hover:text-ink"
            >
              ↗
            </a>
          </div>
        ))}
      </div>
    </div>
  );
}
