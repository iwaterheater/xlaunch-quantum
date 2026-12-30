import { ChipPodium } from "@/components/ChipPodium";
import { useMoney } from "@/lib/api";
import { tradesText } from "@/lib/format";
import { useT } from "@/lib/i18n";
import type { Trader, TraderWindow } from "@/lib/types";
import { Name, PersonAvatar } from "../profile/Name";
import { profileHref } from "../profile/links";
import type { LeaderSort } from "./api";
import { rankTitle } from "./RankMark";

export const pnlTone = (v: number) => (v > 0 ? "text-up" : v < 0 ? "text-down" : "text-ink");
/** +$1.2K / −$300 */
export const signedMoney = (money: (n: number) => string, v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${money(Math.abs(v))}`;

/** The top three of the current window and sort, as chips on a board (components/ChipPodium.tsx). */
export function LeadersPodium({ top, sort, window: win, me }: { top: Trader[]; sort: LeaderSort; window: TraderWindow; me?: string }) {
  const t = useT();
  const money = useMoney();
  return (
    <ChipPodium
      className="pt-4 md:pt-6"
      code={`${sort === "pnl" ? "PNL" : "VOL"} ${win === "all" ? "∞" : win}`}
      places={[0, 1, 2].map((place) => {
        const r = top[place];
        if (!r) return undefined;
        const main = sort === "pnl" ? signedMoney(money, r.pnl) : money(r.volume);
        return {
          key: r.trader,
          to: profileHref(r.trader),
          label: t("Number {n}: {v}", { n: place + 1, v: main }),
          avatar: (size: number) => <PersonAvatar address={r.trader} profile={r.profile} size={size} />,
          title: rankTitle(t, place + 1),
          name: (
            <span className="flex min-w-0 items-center justify-center gap-1.5">
              <Name address={r.trader} profile={r.profile} className="justify-center md:text-[15px]" />
              {me === r.trader && <YouBadge />}
            </span>
          ),
          value: main,
          valueClass: sort === "pnl" ? pnlTone(r.pnl) : "text-ink",
          sub: (
            <span className="num hidden text-[11.5px] text-muted md:block">
              {sort === "pnl" ? t("{v} volume", { v: money(r.volume) }) : t("{v} profit", { v: signedMoney(money, r.pnl) })} ·{" "}
              {tradesText(t, r.trades)}
            </span>
          ),
        };
      })}
    />
  );
}

export function YouBadge() {
  const t = useT();
  return (
    <span className="shrink-0 rounded-[5px] border border-accent/40 bg-accent-soft px-1.5 font-mono text-[9.5px] leading-[16px] tracking-[0.1em] text-accent uppercase">
      {t("You")}
    </span>
  );
}
