import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { fromUnits } from "@/lib/chain/units";
import { useAccount, useErc20Balance } from "@/lib/chain/wallet";
import { cleanSymbol } from "@/components/token";
import { OutsideRow, SOURCE_NAME, sourceCredit, SourceIcon } from "@/components/outside";
import { Avatar, Button, cx, Empty, Modal, Skeleton, Tabs } from "@/components/ui";
import { requestConnect } from "@/components/wallet";
import { BRAND } from "@/config/brand";
import { useMoney, useOutsideCalls, useProfile, useTokenCalls } from "@/lib/api";
import { fmtInt, shortAddr } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { errMessage } from "@/lib/session";
import type { Call, OutsideCall } from "@/lib/types";
import { useCallEligibility, useCallVotes, usePostCall } from "./api";
import { hotFirst, pctStr, signedWith } from "./lib";
import { callShareText, ShareDialog, tokenUrl } from "./Share";
import type { TokenFull } from "./types";
import { Ago, Switch } from "./ui";

// Calls: short public takes on the token from its holders, with likes, dislikes and a chart option; and next to them the
// calls people made about it on pump.fun and GMGN (components/outside).

const MAX = 280;

/** The button next to the tabs that opens the call dialog. */
export function CallButton({ tk, onPosted }: { tk: TokenFull; onPosted: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="primary" onClick={() => setOpen(true)}>
        <Megaphone /> {t("Call")}
      </Button>
      {open && <CallDialog tk={tk} onClose={() => setOpen(false)} onPosted={onPosted} />}
    </>
  );
}

const Megaphone = ({ className = "size-3.5" }: { className?: string }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M18 8a3 3 0 0 1 0 6" />
    <path d="M10 8v11a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1v-5" />
    <path d="m12 8 4.524-3.77a.9.9 0 0 1 1.476.692v12.156a.9.9 0 0 1-1.476.692L12 14H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1h8" />
  </svg>
);

function Gate({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <div className="bg-lattice rounded-[12px] border border-line px-5 py-6 text-center">
      <div className="display text-[16px]">{title}</div>
      <p className="mx-auto mt-1.5 max-w-[320px] text-[13px] leading-snug text-muted">{text}</p>
      <div className="mt-4 flex justify-center">{children}</div>
    </div>
  );
}

function CallDialog({ tk, onClose, onPosted }: { tk: TokenFull; onClose: () => void; onPosted: () => void }) {
  const t = useT();
  const money = useMoney();
  const { address } = useAccount();
  const sym = cleanSymbol(tk.symbol);
  const profile = useProfile(address);
  const elig = useCallEligibility(tk.address, address);
  const { data: raw } = useErc20Balance(tk.address, address, 2000);
  const post = usePostCall(tk.address);
  const [left, setLeft] = useState(0);
  useEffect(() => setLeft(elig.data?.cooldown ?? 0), [elig.data?.cooldown]);
  useEffect(() => {
    if (left <= 0) return;
    const id = setTimeout(() => setLeft((x) => x - 1), 1000);
    return () => clearTimeout(id);
  }, [left]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [onChart, setOnChart] = useState(true);
  const area = useRef<HTMLTextAreaElement>(null);
  const balance = Math.max(elig.data?.balance ?? 0, raw === undefined ? 0 : fromUnits(raw));
  const holds = balance > 0;
  const known = elig.data !== undefined || raw !== undefined;
  const chartOk = !!elig.data?.chartEligible;
  const len = [...text.trim()].length;
  useEffect(() => {
    area.current?.focus();
  }, [known, holds]);

  const submit = async () => {
    if (!len || len > MAX || busy || left > 0 || !holds) return;
    setBusy(true);
    setErr("");
    try {
      await post(text, onChart && chartOk);
      onPosted();
      onClose();
    } catch (e) {
      if ((e as { code?: string }).code === "connect") requestConnect();
      else setErr(errMessage(e, t));
    } finally {
      setBusy(false);
    }
  };

  let body: ReactNode;
  if (!address)
    body = (
      <Gate title={t("Log in")} text={t("Calls are posted by the token's holders.")}>
        <Button onClick={requestConnect}>{t("Log in")}</Button>
      </Gate>
    );
  else if (profile.isLoading) body = <Skeleton className="h-40" />;
  else if (!known) body = <Skeleton className="h-40" />;
  else if (!holds)
    body = (
      <Gate title={t("Hold {s} to call it", { s: sym })} text={t("Calls come from holders only. Buy some first; if you sell everything, you can't call it anymore.")}>
        <Button onClick={onClose}>{t("Buy {s}", { s: sym })}</Button>
      </Gate>
    );
  else
    body = (
      <>
        <div className="flex items-center gap-2.5">
          <Avatar src={profile.data?.avatar} address={address} size={38} />
          <div className="min-w-0">
            <div className="truncate text-[14px] font-semibold">{profile.data?.name || shortAddr(address)}</div>
            <div className="truncate text-[12px] text-muted">
              {t("calling {s} at {m}", { s: sym, m: money(tk.mcap) })}
            </div>
          </div>
        </div>
        <textarea
          ref={area}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === "Enter" && submit()}
          maxLength={MAX + 40}
          rows={4}
          placeholder={t("What's your take on {s}?", { s: sym })}
          aria-label={t("Your call")}
          className="mt-4 w-full resize-none rounded-[16px] border border-line bg-panel-2 px-4 py-3 text-[14.5px] leading-relaxed outline-none transition focus:border-accent"
        />
        {chartOk ? (
          <div className="mt-3 flex items-center justify-between gap-3 rounded-[12px] border border-line bg-panel-2 px-3.5 py-2.5">
            <span className="min-w-0">
              <span className="block text-[13px] font-medium">{t("Show on the chart")}</span>
              <span className="block text-[12px] leading-snug text-muted">{onChart ? t("Everyone sees your initials and take on the chart.") : t("Only in the Calls tab.")}</span>
            </span>
            <Switch on={onChart} label={t("Show on the chart")} onClick={() => setOnChart((v) => !v)} />
          </div>
        ) : (
          <p className="mt-3 rounded-[12px] border border-line bg-panel-2 px-3.5 py-2.5 text-[12.5px] leading-snug text-muted">
            {t("To show on the chart you need to hold at least {m} {s}. This call goes to the Calls tab.", { m: fmtInt(elig.data?.chartMin ?? 0), s: sym })}
          </p>
        )}
        <div className="mt-3 flex items-center justify-between gap-3">
          <span className={cx("num text-[12px]", len > MAX ? "text-down" : "text-muted")}>
            {len}/{MAX}
          </span>
          <Button variant="primary" onClick={submit} disabled={!len || len > MAX || busy || left > 0}>
            <Megaphone />
            <span className="num">
              {busy ? t("Posting…") : left > 0 ? t("Next call in {t}", { t: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` }) : t("Post call")}
            </span>
          </Button>
        </div>
        {err && <p className="mt-3 rounded-[10px] border border-down/30 bg-down/10 px-3 py-2 text-[12.5px] text-down">{err}</p>}
        <p className="mt-3 text-[11.5px] leading-snug text-subtle">
          {t("Public, under your profile's name. Holders only, one call every 2 minutes. The first call asks your wallet to sign in once (no transaction, no gas).")}
        </p>
      </>
    );
  return (
    <Modal open onClose={onClose} title={t("Call {s}", { s: sym })} width={480}>
      {body}
    </Modal>
  );
}

const Thumb = ({ down }: { down?: boolean }) => (
  <svg viewBox="0 0 24 24" className={cx("size-3.5", down && "rotate-180")} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M7 10v12" />
    <path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z" />
  </svg>
);

function Votes({ call, mine, me, onVote }: { call: Call; mine: number; me: string; onVote: (v: number) => Promise<void> }) {
  const t = useT();
  const [err, setErr] = useState("");
  const own = !!me && me === call.address.toLowerCase();
  const click = (v: number) => async () => {
    if (!me) return requestConnect();
    if (own) return;
    setErr("");
    try {
      await onVote(mine === v ? 0 : v);
    } catch (e) {
      if ((e as { code?: string }).code === "connect") return requestConnect();
      setErr(errMessage(e, t));
      setTimeout(() => setErr(""), 3500);
    }
  };
  const cls = (on: boolean, tone: string) =>
    cx("num inline-flex h-[26px] items-center gap-1 rounded-[6px] px-2 text-[12px] transition disabled:cursor-default disabled:opacity-50", on ? tone : "text-muted hover:bg-panel-2 hover:text-ink");
  return (
    <span className="inline-flex items-center gap-0.5">
      <button type="button" onClick={click(1)} disabled={own} aria-pressed={mine === 1} title={own ? t("Your call") : t("Like")} className={cls(mine === 1, "bg-accent-soft text-up")}>
        <Thumb />
        {call.likes ? <span>{call.likes}</span> : null}
      </button>
      <button type="button" onClick={click(-1)} disabled={own} aria-pressed={mine === -1} title={own ? t("Your call") : t("Dislike")} className={cls(mine === -1, "bg-down/10 text-down")}>
        <Thumb down />
        {call.dislikes ? <span>{call.dislikes}</span> : null}
      </button>
      {err && <span className="ml-1 text-[11.5px] text-down">{err}</span>}
    </span>
  );
}

type From = "all" | "here" | OutsideCall["source"];

/** The token's calls: from its holders here and, with their sources connected, from pump.fun and GMGN. */
export function CallsTab({ tk }: { tk: TokenFull }) {
  const t = useT();
  const money = useMoney();
  const { data, isLoading, isError } = useTokenCalls(tk.address);
  const { mine, vote, me } = useCallVotes(tk.address);
  const outside = useOutsideCalls(tk.address).data;
  const [share, setShare] = useState<Call | null>(null);
  const [from, setFrom] = useState<From>("all");
  const [shown, setShown] = useState(40);
  if (isLoading) return <Skeleton className="h-40" />;
  if (isError && !data) return <Empty title={t("Couldn't load calls")} sub={t("Try again in a moment.")} />;
  const ours = hotFirst(data ?? []);
  const theirs = outside?.calls ?? [];
  const sources = outside?.sources ?? [];
  const tabs: { value: From; label: ReactNode }[] = [
    { value: "all", label: t("All") },
    { value: "here", label: `${BRAND}${ours.length ? ` ${ours.length}` : ""}` },
    ...sources.map((s) => {
      const n = theirs.filter((c) => c.source === s).length;
      return {
        value: s,
        label: (
          <span className="inline-flex items-center gap-1.5">
            <SourceIcon source={s} /> {SOURCE_NAME[s]}
            {n > 0 && ` ${n}`}
          </span>
        ),
      };
    }),
  ];
  // hot ones of ours stay on top, then everything by time
  type Row = { ts: number; hot: boolean; own?: (typeof ours)[number]; out?: OutsideCall };
  const here: Row[] = from === "all" || from === "here" ? ours.map((c) => ({ ts: c.created_at, hot: c.hot, own: c })) : [];
  const elsewhere: Row[] = from === "here" ? [] : theirs.filter((c) => from === "all" || c.source === from).map((c) => ({ ts: c.ts, hot: false, out: c }));
  const rows = [...here, ...elsewhere].sort((a, b) => Number(b.hot) - Number(a.hot) || b.ts - a.ts);
  const credited = sources.filter((s) => (from === "all" || from === s) && theirs.some((c) => c.source === s));
  return (
    <>
      {share && (
        <ShareDialog open onClose={() => setShare(null)} title={t("Share call")} text={callShareText(t, tk.symbol, share.text, money(share.mcap))} url={tokenUrl(tk.address)} />
      )}
      {sources.length > 0 && (
        <div className="no-scrollbar mb-1 overflow-x-auto">
          <Tabs value={from} onChange={(v) => (setFrom(v), setShown(40))} items={tabs} className="*:shrink-0 *:whitespace-nowrap" />
        </div>
      )}
      {!rows.length && (
        <Empty
          title={t("No calls yet")}
          sub={from === "all" || from === "here" ? t("Be the first holder to call this token.") : t("Calls of this token on {site} appear here on their own.", { site: SOURCE_NAME[from] })}
        />
      )}
      <ul className="divide-y divide-line">
        {rows.slice(0, shown).map((row) => {
          if (row.out)
            return (
              <li key={row.out.id} className="px-2 py-3.5 sm:px-3">
                <OutsideRow c={row.out} mcap={tk.mcap} />
              </li>
            );
          const c = row.own!;
          const since = c.mcap > 0 ? (tk.mcap / c.mcap - 1) * 100 : 0;
          const pnl = c.position?.pnl ?? 0;
          const href = `/profile/${c.address.toLowerCase()}`;
          return (
            <li key={c.id} className={cx("flex gap-3 px-2 py-3.5 sm:px-3", c.hot && "rounded-[12px] border border-warn/30 bg-warn/5")}>
              <Link to={href} className="shrink-0">
                <Avatar src={c.profile?.avatar} address={c.address} size={36} />
              </Link>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px]">
                  <Link to={href} className={cx("min-w-0 truncate font-semibold hover:underline", !c.profile?.name && "hex")}>
                    {c.profile?.name || shortAddr(c.address)}
                  </Link>
                  <span className="text-subtle">·</span>
                  <Ago ts={c.created_at} className="text-muted" />
                  {c.hot && (
                    <span title={t("{n} likes in the last hour", { n: c.likes_hour ?? 0 })} className="label inline-flex items-center gap-1 rounded-[5px] bg-warn px-1.5 py-0.5 text-[9.5px] text-bg">
                      🔥 {t("Hot")}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[14.5px] leading-snug break-words whitespace-pre-line">{c.text}</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11.5px]">
                  <span className="num rounded-[5px] border border-line px-1.5 py-0.5 text-muted">{t("called at {m}", { m: money(c.mcap) })}</span>
                  <span className={cx("num rounded-[5px] px-1.5 py-0.5", since >= 0 ? "bg-accent-soft text-up" : "bg-down/10 text-down")}>
                    {t("{p} since", { p: pctStr(since) })}
                  </span>
                  {c.position && (
                    <span className={cx("num rounded-[5px] px-1.5 py-0.5", pnl >= 0 ? "bg-accent-soft text-up" : "bg-down/10 text-down")}>
                      {t("PnL")} {signedWith(money, pnl)} ({pctStr(c.position.pnlPct, 0)})
                    </span>
                  )}
                  {c.position && <span className="num rounded-[5px] border border-line px-1.5 py-0.5 text-muted">{t("holds {m}", { m: money(c.position.value) })}</span>}
                  {c.on_chart && <span className="rounded-[5px] bg-gold-soft px-1.5 py-0.5 text-gold">{t("On chart")}</span>}
                  <span className="ml-auto inline-flex items-center gap-1.5">
                    <Votes call={c} mine={mine[c.id] ?? 0} me={me} onVote={(v) => vote(c, v)} />
                    <button type="button" onClick={() => setShare(c)} className="label rounded-[6px] border border-line-2 px-2 py-0.5 text-[10px] text-ink hover:border-ink">
                      {t("Share")}
                    </button>
                  </span>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {rows.length > shown && (
        <div className="flex justify-center py-3">
          <Button variant="ghost" size="sm" onClick={() => setShown((n) => n + 40)}>
            {t("Show more")}
          </Button>
        </div>
      )}
      {credited.length > 0 && <p className="border-t border-line px-2 pt-3 text-[11.5px] text-subtle sm:px-3">{credited.map((s) => sourceCredit(t, s)).join(" · ")}</p>}
    </>
  );
}
