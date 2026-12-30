import { useState } from "react";
import { Link } from "react-router";
import { BRAND } from "@/config/brand";
import { cleanSymbol, progressOf } from "@/components/token";
import { cx, CurveProgress, Skeleton, StateBadge, TokenImage } from "@/components/ui";
import { useMoney } from "@/lib/api";
import { ago, fmtNum } from "@/lib/format";
import { useT } from "@/lib/i18n";
import type { Profile, Token, Trade, UserPosition } from "@/lib/types";
import { pnlTone, signedMoney } from "../leaders/Podium";
import { RankMark } from "../leaders/RankMark";
import { useProfileCalls, type ProfileCall } from "./api";
import { displayName } from "./links";
import { PadEmpty, TimeToggle } from "./Positions";
import { ShareModal } from "./Share";

// The smaller lists of the profile: activity, launched tokens, calls, best trades.

export function ActivityList({ trades }: { trades: Trade[] }) {
  const t = useT();
  const money = useMoney();
  const [newest, setNewest] = useState(true);
  if (!trades.length) return <PadEmpty title={t("No trades.")} />;
  const list = newest ? trades : [...trades].reverse();
  return (
    <div>
      <div className="flex items-center px-4 pb-1.5 sm:px-5">
        <TimeToggle newest={newest} onChange={setNewest} label={t("Time")} />
      </div>
      {list.map((d) => (
        <Link key={d.id} to={`/token/${d.token}`} className="flex items-center gap-3 border-t border-line px-4 py-2.5 text-[13.5px] hover:bg-panel-2 sm:px-5">
          <span className="num w-10 shrink-0 text-[11.5px] text-subtle sm:w-14">{ago(d.ts)}</span>
          <TokenImage src={d.image} address={d.token} size={28} rounded="rounded-[8px]" />
          <span className={cx("w-10 shrink-0 font-mono text-[10.5px] tracking-[0.08em] uppercase", d.is_buy ? "text-up" : "text-down")}>{d.is_buy ? t("Buy") : t("Sell")}</span>
          <span className="min-w-0 flex-1 truncate">
            <span translate="no" className="font-medium">
              {cleanSymbol(d.symbol)}
            </span>{" "}
            <span className="text-muted">{d.name}</span>
          </span>
          <span className="num hidden text-[12.5px] text-muted sm:inline">{fmtNum(d.amount)}</span>
          <span className="num w-24 shrink-0 text-right font-medium">{money(d.eth)}</span>
        </Link>
      ))}
    </div>
  );
}

export function CreatedList({ tokens }: { tokens: Token[] }) {
  const t = useT();
  const money = useMoney();
  const [newest, setNewest] = useState(true);
  if (!tokens.length) return <PadEmpty title={t("No tokens launched yet.")} />;
  const list = [...tokens].sort((a, b) => (newest ? b.created_at - a.created_at : a.created_at - b.created_at));
  return (
    <div className="px-4 pb-4 sm:px-5">
      <div className="flex justify-end pb-2">
        <TimeToggle newest={newest} onChange={setNewest} label={t("Launched")} />
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {list.map((tk) => (
          <Link key={tk.address} to={`/token/${tk.address}`} className="flex items-center gap-3 rounded-[12px] border border-line p-3 transition-colors hover:border-line-2 hover:bg-panel-2">
            <TokenImage src={tk.image} address={tk.address} size={42} />
            <span className="min-w-0 flex-1">
              <span translate="no" className="block truncate text-[14.5px] font-semibold">
                {cleanSymbol(tk.symbol)}
              </span>
              <span className="block truncate text-[12px] text-muted">
                {tk.name} · <span className="num">{ago(tk.created_at)}</span>
              </span>
              <CurveProgress value={progressOf(tk)} cells={18} className="mt-1.5" />
            </span>
            <span className="flex shrink-0 flex-col items-end gap-1">
              <span className="num text-[13px] font-medium">{money(tk.mcap)}</span>
              <StateBadge graduated={tk.graduated} venue={tk.venue} />
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}

const callChange = (c: { mcap: number; mcap_now: number }) => (c.mcap > 0 ? (c.mcap_now / c.mcap - 1) * 100 : 0);

function Change({ v, className }: { v: number; className?: string }) {
  return (
    <span translate="no" className={cx("num font-medium", v > 0 ? "text-up" : v < 0 ? "text-down" : "text-muted", className)}>
      {v > 0 ? "+" : ""}
      {v.toFixed(1)}%
    </span>
  );
}

export function ShareIcon({ className = "size-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 3v12" />
      <path d="m7 8 5-5 5 5" />
      <path d="M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" />
    </svg>
  );
}

/** Calls this wallet made, newest first; the latest one large. Each can be shared. */
export function CallsList({ address, profile }: { address: string; profile: Profile | null | undefined }) {
  const t = useT();
  const money = useMoney();
  const { data, isLoading, isError } = useProfileCalls(address);
  const [share, setShare] = useState<ProfileCall | null>(null);
  if (isLoading)
    return (
      <div className="flex flex-col gap-2 px-4 pb-4 sm:px-5">
        <Skeleton className="h-32" />
        <Skeleton className="h-14" />
        <Skeleton className="h-14" />
      </div>
    );
  if (isError && !data) return <PadEmpty title={t("Couldn't load calls. Retrying…")} />;
  if (!data?.length) return <PadEmpty title={t("No calls yet.")} sub={t("A call is a short public note on a token, posted from its page by someone who holds it.")} />;
  const [first, ...rest] = data;
  const who = displayName(address, profile);
  const shareBtn = (c: ProfileCall, cls: string) => (
    <button
      type="button"
      onClick={() => setShare(c)}
      aria-label={t("Share this call")}
      title={t("Share this call")}
      className={cx("grid size-7 place-items-center rounded-full text-muted transition hover:bg-panel-2 hover:text-ink", cls)}
    >
      <ShareIcon />
    </button>
  );
  return (
    <div className="px-4 pb-4 sm:px-5">
      <div className="relative rounded-[12px] border border-line transition hover:border-line-2">
        <Link to={`/token/${first.token}`} className="block p-4">
          <span className="flex items-center gap-2.5 pr-8">
            <TokenImage src={first.image} address={first.token} size={32} rounded="rounded-[8px]" />
            <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">
              <span translate="no">{cleanSymbol(first.symbol)}</span> <span className="text-[12px] font-normal text-muted">{first.name}</span>
            </span>
            <span className="num shrink-0 text-[11.5px] text-subtle">{ago(first.created_at)}</span>
          </span>
          <span className="mt-3 line-clamp-5 block text-[15px] leading-relaxed break-words whitespace-pre-line">{first.text}</span>
          <span className="num mt-3 flex flex-wrap items-center gap-x-2 text-[12px] text-muted">
            {money(first.mcap)} → {money(first.mcap_now)} <Change v={callChange(first)} />
          </span>
        </Link>
        {shareBtn(first, "absolute top-3.5 right-3")}
      </div>
      {rest.length > 0 && (
        <div className="mt-2">
          {rest.map((c) => (
            <div key={c.id} className="flex items-start border-b border-line last:border-0 hover:bg-panel-2">
              <Link to={`/token/${c.token}`} className="flex min-w-0 flex-1 items-start gap-2.5 px-1 py-2.5">
                <TokenImage src={c.image} address={c.token} size={26} rounded="rounded-[7px]" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span className="truncate text-[13px] font-semibold">
                      <span translate="no">{cleanSymbol(c.symbol)}</span> <span className="text-[11.5px] font-normal text-muted">{c.name}</span>
                    </span>
                    <span className="num shrink-0 text-[11px] text-subtle">{ago(c.created_at)}</span>
                  </span>
                  <span className="mt-0.5 line-clamp-2 block text-[12.5px] leading-snug break-words text-muted">{c.text}</span>
                </span>
                <Change v={callChange(c)} className="shrink-0 text-[12px]" />
              </Link>
              {shareBtn(c, "mt-2 shrink-0")}
            </div>
          ))}
        </div>
      )}
      {share && (
        <ShareModal
          open
          onClose={() => setShare(null)}
          title={t("Share this call")}
          url={`${location.origin}/token/${share.token}`}
          text={t("{who} called ${sym} on {brand}: “{text}”", { who, sym: cleanSymbol(share.symbol), brand: BRAND, text: share.text.slice(0, 120) })}
        >
          <div className="panel bg-lattice p-4">
            <div className="flex items-center gap-2.5">
              <TokenImage src={share.image} address={share.token} size={36} />
              <span className="min-w-0 flex-1">
                <span translate="no" className="block truncate font-semibold">
                  ${cleanSymbol(share.symbol)}
                </span>
                <span className="block truncate text-[12px] text-muted">{t("Called by {who}", { who })}</span>
              </span>
              <Change v={callChange(share)} className="text-[15px]" />
            </div>
            <p className="mt-3 line-clamp-4 text-[14px] leading-relaxed break-words whitespace-pre-line">{share.text}</p>
            <div className="num mt-2 text-[12px] text-muted">
              {money(share.mcap)} → {money(share.mcap_now)}
            </div>
          </div>
        </ShareModal>
      )}
    </div>
  );
}

/** The wallet's best positions by PnL. */
export function BestTrades({ rows, loading }: { rows: UserPosition[] | undefined; loading: boolean }) {
  const t = useT();
  const money = useMoney();
  return (
    <aside className="panel p-5 lg:sticky lg:top-[88px]">
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="display text-[17px]">{t("Best trades")}</h2>
        <span className="label text-[10px]">{t("by PnL")}</span>
      </div>
      {loading ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-14" />
          ))}
        </div>
      ) : rows?.length ? (
        <ol className="-mx-2 flex flex-col">
          {rows.map((d, i) => (
            <li key={d.address}>
              <Link to={`/token/${d.address}`} className="flex items-center gap-3 rounded-[10px] px-2 py-2.5 transition-colors hover:bg-panel-2">
                <span className="grid w-8 shrink-0 place-items-center">{i < 3 ? <RankMark rank={i + 1} size={30} /> : <span className="num text-[12.5px] text-subtle">{i + 1}</span>}</span>
                <TokenImage src={d.image} address={d.address} size={40} />
                <span className="min-w-0 flex-1">
                  <span translate="no" className="block truncate text-[14.5px] font-semibold">
                    {cleanSymbol(d.symbol)}
                  </span>
                  <span className="block truncate text-[12px] text-muted">
                    {d.name} · {t("spent {m}", { m: money(d.spent) })}
                  </span>
                </span>
                <span className={cx("num text-right text-[13.5px] font-medium", pnlTone(d.pnl))}>
                  {signedMoney(money, d.pnl)}
                  <span className="block text-[11.5px]">
                    {d.pnlPct >= 0 ? "+" : ""}
                    {d.pnlPct.toFixed(0)}%
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      ) : (
        <p className="py-8 text-center text-[13.5px] text-muted">{t("No trades yet.")}</p>
      )}
    </aside>
  );
}
