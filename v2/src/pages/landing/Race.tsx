import { Link } from "react-router";
import { NETWORK } from "@/config/network";
import { cleanSymbol, progressOf } from "@/components/token";
import { ButtonLink, CurveProgress, SectionHead, Skeleton, TokenImage } from "@/components/ui";
import { useMoney, useTokenCount, useTokens } from "@/lib/api";
import { fmtInt, fmtNum, fmtOkb, shortDate } from "@/lib/format";
import { useT } from "@/lib/i18n";

// Graduation on the home page: the tokens closest to it, each with how much of its own mark is in the pool, and the
// ones already through.

const SHOW = 8;

export function Race() {
  const t = useT();
  const money = useMoney();
  const { data: closest } = useTokens({ sort: "graduating", filter: "climbing", limit: SHOW }, { refetchInterval: 20_000 });
  const { data: graduated } = useTokens({ sort: "mcap", filter: "graduated", limit: 5 }, { refetchInterval: 60_000 });
  const total = useTokenCount("graduated").data?.total;
  if (closest && !closest.length) return null;
  return (
    <section className="mx-auto max-w-[1680px] px-4 pt-14 sm:px-6 md:pt-20">
      <SectionHead
        eyebrow={t("Graduation")}
        title={t("Closest to graduation.")}
        sub={t("A token graduates once its pool holds {target}, or as much in its own pair.", { target: fmtOkb(NETWORK.graduateAt) })}
        right={
          <ButtonLink to="/tokens?filter=climbing&sort=graduating" variant="ghost" size="sm" arrow>
            {t("View all")}
          </ButtonLink>
        }
      />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="panel overflow-hidden">
          <div className="grid h-[calc(100%+1px)] auto-rows-fr gap-x-px bg-line lg:grid-cols-2">
            {closest
              ? closest.map((tk, i) => (
                  <Link key={tk.address} to={`/token/${tk.address}`} className="group grid grid-cols-[16px_40px_minmax(0,1fr)] items-center gap-3 border-b border-line bg-panel px-4 py-3 transition-colors hover:bg-panel-2 sm:px-5">
                    <span className="num text-[12px] text-subtle">{i + 1}</span>
                    <TokenImage src={tk.image} address={tk.address} size={40} />
                    <span className="min-w-0">
                      <span className="flex items-baseline gap-2">
                        <span translate="no" className="truncate text-[14px] font-semibold group-hover:text-accent">
                          {cleanSymbol(tk.symbol)}
                        </span>
                        <span className="num ml-auto shrink-0 text-[12px] text-muted">
                          <b className="font-medium text-ink">{fmtNum(tk.real_eth_native ?? 0, 2)}</b> / {fmtNum(tk.raise_target_native ?? 0, 0)} <span translate="no">{tk.quote_symbol}</span>
                        </span>
                      </span>
                      <CurveProgress value={progressOf(tk)} cells={34} showLabel className="mt-1.5" />
                    </span>
                  </Link>
                ))
              : Array.from({ length: SHOW }, (_, i) => (
                  <div key={i} className="border-b border-line bg-panel px-5 py-3">
                    <Skeleton className="h-10" />
                  </div>
                ))}
          </div>
        </div>
        <div className="panel frame relative flex min-w-0 flex-col overflow-hidden p-5">
          <span aria-hidden className="pointer-events-none absolute -top-20 -right-16 size-56 rounded-full bg-gold/20 blur-3xl" />
          <div className="relative flex items-end justify-between gap-3">
            <span>
              <span className="label block text-[10px] text-gold">◆ {t("Graduated so far")}</span>
              <span className="num mt-2 block text-[38px] leading-none font-semibold">{total != null ? fmtInt(total) : "…"}</span>
            </span>
            <Link to="/tokens?filter=graduated" className="text-[12.5px] text-muted transition hover:text-gold">
              {t("View all")} →
            </Link>
          </div>
          <div className="relative mt-4 flex flex-col">
            {graduated?.map((tk) => (
              <Link key={tk.address} to={`/token/${tk.address}`} className="group flex min-w-0 items-center gap-3 border-t border-line py-2.5">
                <TokenImage src={tk.image} address={tk.address} size={34} />
                <span className="min-w-0 flex-1">
                  <span translate="no" className="block truncate text-[13.5px] font-semibold group-hover:text-gold">
                    {cleanSymbol(tk.symbol)}
                  </span>
                  {tk.graduated_at && <span className="block text-[11.5px] text-muted">{shortDate(tk.graduated_at)}</span>}
                </span>
                <span className="num text-[13px]">{money(tk.mcap)}</span>
              </Link>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
