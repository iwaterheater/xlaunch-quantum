import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useAccount } from "@/lib/chain/wallet";
import { cleanSymbol } from "@/components/token";
import { cx, TokenImage } from "@/components/ui";
import { toast } from "@/components/toast";
import { requestConnect } from "@/components/wallet";
import { useMoney } from "@/lib/api";
import { ago } from "@/lib/format";
import { useT } from "@/lib/i18n";
import type { Call } from "@/lib/types";
import { Name, PersonAvatar } from "../profile/Name";
import { profileHref } from "../profile/links";
import { errMessage, isConnectError } from "@/lib/session";
import { useMyVotes, useVote } from "./api";

/** Puts React nodes into a translated sentence: tn(t("{name} called {symbol}"), { name: <a/>, symbol: <b/> }). */
export function tn(template: string, nodes: Record<string, ReactNode>) {
  return template.split(/(\{\w+\})/).map((part, i) => {
    const m = /^\{(\w+)\}$/.exec(part);
    return <Fragment key={i}>{m && m[1] in nodes ? nodes[m[1]] : part}</Fragment>;
  });
}

/** True once the element has been on screen (used to fetch per-token vote state only for visible calls). */
function useSeen<T extends Element>() {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setSeen(true), { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return [ref, seen] as const;
}

export const callChange = (c: { mcap: number; mcap_now?: number }) => (c.mcap > 0 ? ((c.mcap_now ?? c.mcap) / c.mcap - 1) * 100 : 0);

function Thumb({ down }: { down?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className={cx("size-[14px]", down && "rotate-180")} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M7 10v12" />
      <path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z" />
    </svg>
  );
}

function Votes({ call, seen, patch }: { call: Call; seen: boolean; patch?: (fn: (c: Call) => Call) => void }) {
  const t = useT();
  const { address } = useAccount();
  const me = address?.toLowerCase();
  const { data: votes } = useMyVotes(call.token ?? "", seen && !!call.token);
  const vote = useVote();
  const [busy, setBusy] = useState(false);
  const mine = votes?.[call.id] ?? 0;
  const own = !!me && me === call.address.toLowerCase();

  const press = (v: 1 | -1) => async () => {
    if (!me) return requestConnect();
    if (own || busy) return;
    setBusy(true);
    try {
      await vote(call, mine === v ? 0 : v, mine, patch);
    } catch (e) {
      if (isConnectError(e)) requestConnect();
      else toast({ title: t("Couldn't save your vote"), body: errMessage(e, t), tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  const btn = (on: boolean, tone: string) =>
    cx(
      "num inline-flex h-7 items-center gap-1.5 rounded-full border px-2 text-[12px] transition active:scale-[0.95] disabled:cursor-default disabled:opacity-50",
      on ? tone : "border-transparent text-muted hover:border-line-2 hover:text-ink",
    );
  return (
    <span className="inline-flex items-center gap-1">
      <button type="button" onClick={press(1)} disabled={own} aria-pressed={mine === 1} title={own ? t("Your call") : t("Like")} className={btn(mine === 1, "border-up/40 bg-accent-soft text-up")}>
        <Thumb />
        {call.likes ? <span>{call.likes}</span> : null}
      </button>
      <button type="button" onClick={press(-1)} disabled={own} aria-pressed={mine === -1} title={own ? t("Your call") : t("Dislike")} className={btn(mine === -1, "border-down/40 text-down")}>
        <Thumb down />
        {call.dislikes ? <span>{call.dislikes}</span> : null}
      </button>
      {call.likes_hour > 0 && (
        <span className="label ml-1 text-[9.5px] text-warn" title={t("Likes in the last hour")}>
          ▲ {call.likes_hour} / 1h
        </span>
      )}
    </span>
  );
}

/** One call: who made it, what they said, the token and how it moved since, and the votes. */
export function CallCard({ call, fresh, patch }: { call: Call; fresh?: boolean; patch?: (fn: (c: Call) => Call) => void }) {
  const t = useT();
  const money = useMoney();
  const [ref, seen] = useSeen<HTMLElement>();
  const href = profileHref(call.address);
  const token = call.token ?? "";
  const d = callChange(call);
  const tone = d > 0 ? "text-up" : d < 0 ? "text-down" : "text-muted";
  const pos = call.position && call.position.balance > 0 ? call.position : null;
  return (
    <article ref={ref} className={cx("relative border-b border-line px-4 py-4 sm:px-5", fresh && "rise bg-accent-soft/40")}>
      {fresh && <i className="absolute inset-y-3 left-0 w-[2px] rounded-full bg-accent" />}
      <div className="flex gap-3">
        <Link to={href} className="shrink-0" aria-label={call.profile?.name ?? call.address}>
          <PersonAvatar address={call.address} profile={call.profile} size={38} />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2 text-[13.5px]">
            <Link to={href} className="min-w-0 font-semibold hover:text-accent">
              <Name address={call.address} profile={call.profile} />
            </Link>
            <span className="num shrink-0 text-[11.5px] text-subtle">{ago(call.created_at)}</span>
            {pos ? (
              <span title={t("What this wallet has made on this token so far")} className={cx("num ml-auto shrink-0 rounded-[6px] border border-line-2 px-1.5 py-px text-[11px]", pos.pnl >= 0 ? "text-up" : "text-down")}>
                {t("Holding")} {pos.pnlPct >= 0 ? "+" : "−"}
                {Math.abs(pos.pnlPct).toFixed(0)}%
              </span>
            ) : call.position ? (
              <span className="ml-auto shrink-0 rounded-[6px] border border-line-2 px-1.5 py-px font-mono text-[10px] tracking-[0.08em] text-muted uppercase">{t("Exited")}</span>
            ) : null}
          </div>
          <p className="mt-1.5 text-[14.5px] leading-[1.5] break-words whitespace-pre-wrap text-ink/90">{call.text}</p>
          {token && (
            <Link to={`/token/${token}`} className="mt-2.5 flex items-center gap-3 rounded-[12px] border border-line bg-panel-2 p-2.5 transition hover:border-line-2">
              <TokenImage src={call.image} address={token} size={36} />
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-baseline gap-1.5">
                  <span translate="no" className="truncate text-[13.5px] font-semibold">
                    {cleanSymbol(call.symbol)}
                  </span>
                  <span className="truncate text-[12px] text-muted">{call.name}</span>
                  {call.graduated ? <span className="text-[10px] text-gold">◆</span> : null}
                </span>
                <span className="num mt-0.5 block truncate text-[11.5px] text-muted">
                  {t("Mcap")} {money(call.mcap)} → <span className={tone}>{money(call.mcap_now ?? call.mcap)}</span>
                </span>
              </span>
              <span className={cx("num shrink-0 text-[13.5px] font-medium", tone)}>
                {d > 0 ? "+" : d < 0 ? "−" : ""}
                {Math.abs(d).toFixed(d !== 0 && Math.abs(d) < 10 ? 2 : 0)}%
              </span>
            </Link>
          )}
          <div className="mt-2 -ml-2">
            <Votes call={call} seen={seen} patch={patch} />
          </div>
        </div>
      </div>
    </article>
  );
}
