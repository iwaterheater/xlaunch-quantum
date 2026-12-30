import { useState } from "react";
import { ChipPodium } from "@/components/ChipPodium";
import { Avatar, ButtonLink, Empty, SectionHead, Skeleton, Tabs } from "@/components/ui";
import { useMoney, useTraders } from "@/lib/api";
import { period, shortAddr } from "@/lib/format";
import { useT } from "@/lib/i18n";
import type { TraderWindow } from "@/lib/types";

// The top three traders of the window on the landing page, as chips on a board (components/ChipPodium.tsx).

export function Podium() {
  const t = useT();
  const money = useMoney();
  const [w, setW] = useState<TraderWindow>("24h");
  const { data, isLoading } = useTraders(w, "pnl", 0, 3);
  return (
    <section className="mx-auto max-w-[1680px] px-4 pt-14 sm:px-6 md:pt-20">
      <SectionHead
        eyebrow={t("Leaders")}
        title={t("Who trades it best.")}
        sub={t("Ranked by realized and open PnL.")}
        right={
          <div className="flex items-center gap-2">
            <Tabs
              size="sm"
              value={w}
              onChange={setW}
              items={(["24h", "7d", "30d", "all"] as TraderWindow[]).map((x) => ({ value: x, label: x === "all" ? t("All") : period(x) }))}
            />
            <ButtonLink to="/leaders" variant="ghost" size="sm" arrow className="max-sm:hidden">
              {t("View all")}
            </ButtonLink>
          </div>
        }
      />
      {isLoading ? (
        <Skeleton className="h-80" />
      ) : data?.length ? (
        <ChipPodium
          className="pt-6"
          code={`PNL ${w === "all" ? "∞" : w}`}
          places={[0, 1, 2].map((i) => {
            const r = data[i];
            return (
              r && {
                key: r.trader,
                to: `/profile/${r.trader}`,
                avatar: (size: number) => <Avatar src={r.profile?.avatar} address={r.trader} size={size} />,
                name: r.profile?.name || shortAddr(r.trader),
                value: (r.pnl >= 0 ? "+" : "") + money(r.pnl),
                valueClass: r.pnl >= 0 ? "text-up" : "text-down",
              }
            );
          })}
        />
      ) : (
        <Empty title={t("No trades in this window")} />
      )}
    </section>
  );
}
