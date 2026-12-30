import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAccount } from "@/lib/chain/wallet";
import { Link } from "react-router";
import { BRAND } from "@/config/brand";
import { OutsideRow, SOURCE_NAME, sourceCredit, SourceIcon } from "@/components/outside";
import { cleanSymbol } from "@/components/token";
import { Button, ButtonLink, Empty, Eyebrow, Panel, Skeleton, Tabs, TokenImage } from "@/components/ui";
import { toast } from "@/components/toast";
import { requestConnect } from "@/components/wallet";
import { useCallKings, useOutsideFeed, useStats } from "@/lib/api";
import { fmtInt } from "@/lib/format";
import { useT } from "@/lib/i18n";
import type { Call, OutsideCall } from "@/lib/types";
import { useTitle } from "@/lib/title";
import { fetchOlderCalls, useCallsFeed, useFollowingCalls, useHeldCalls } from "./calls/api";
import { CallCard } from "./calls/CallCard";
import { Kings } from "./calls/Kings";
import { useUser } from "@/lib/api";
import { errMessage, useSession } from "@/lib/session";

// The calls hall: every call as it is posted, today's top callers, and four views: all, hot in the last hour,
// from wallets you follow, and on tokens you hold; plus one for each other site whose calls on our tokens we get
// (pump.fun, GMGN). Older calls load as you scroll.

type View = "all" | "hot" | "following" | "hold" | OutsideCall["source"];

export default function Calls() {
  const t = useT();
  useTitle(t("Calls"));
  const { data: kings } = useCallKings();
  return (
    <div className="flex flex-col gap-6 pb-10">
      <header className="max-w-[760px]">
        <Eyebrow>
          {t("Calls hall")}
          {kings ? <span className="text-subtle">· {t("{n} calls today", { n: fmtInt(kings.calls_today) })}</span> : null}
        </Eyebrow>
        <h1 className="display mt-3 text-[clamp(32px,4vw,56px)]">{t("Calls")}</h1>
        <p className="mt-3 text-[15px] text-muted">{t("Short public notes from holders, each pinned to the market cap at the moment it was posted. Watch who called it early.")}</p>
      </header>
      <Kings />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Feed />
        <Aside />
      </div>
    </div>
  );
}

function Aside() {
  const t = useT();
  const { address } = useAccount();
  const steps = [
    [t("Hold the token"), t("Only wallets that hold a token can call it, from the token's page.")],
    [t("Say it in a line"), t("The call is stamped with the market cap at that moment.")],
    [t("Let it ride"), t("Its multiple is measured from there. The day's best calls take the top ten.")],
  ];
  return (
    <aside className="flex flex-col gap-4 lg:sticky lg:top-[88px]">
      <Panel className="p-5">
        <div className="label">{t("How calls work")}</div>
        <ol className="mt-3 flex flex-col gap-3">
          {steps.map(([h, b], i) => (
            <li key={h} className="flex gap-3">
              <span className="num grid size-6 shrink-0 place-items-center rounded-[6px] border border-accent/40 text-[11px] text-accent">{i + 1}</span>
              <span>
                <span className="block text-[13.5px] font-medium">{h}</span>
                <span className="block text-[12.5px] leading-snug text-muted">{b}</span>
              </span>
            </li>
          ))}
        </ol>
        <div className="mt-5 flex flex-wrap gap-2">
          <ButtonLink to="/tokens" size="sm" variant="outline" arrow>
            {t("Find a token")}
          </ButtonLink>
          {address && (
            <ButtonLink to={`/profile/${address.toLowerCase()}`} size="sm" variant="ghost">
              {t("My calls")}
            </ButtonLink>
          )}
        </div>
      </Panel>
    </aside>
  );
}

/** Calls on our tokens made on another site, newest first. */
function Elsewhere({ source }: { source: OutsideCall["source"] }) {
  const t = useT();
  const { data, isLoading, isError } = useOutsideFeed(source);
  const site = SOURCE_NAME[source];
  if (isLoading)
    return (
      <div className="flex flex-col gap-3 p-4 sm:p-5">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-[112px]" />
        ))}
      </div>
    );
  if (!data?.calls.length)
    return (
      <div className="p-5">
        <Empty title={isError ? t("Couldn't load calls. Retrying…") : t("No calls yet.")} sub={isError ? undefined : t("Calls of our tokens on {site} appear here on their own.", { site })} />
      </div>
    );
  return (
    <>
      <ul>
        {data.calls.map((c) => (
          <li key={c.id} className="border-b border-line px-4 py-4 sm:px-5">
            <OutsideRow
              c={c}
              mcap={c.mcap_now ?? 0}
              token={
                <Link to={`/token/${c.token}`} className="mt-2 inline-flex max-w-full items-center gap-2 rounded-full border border-line bg-panel-2 py-1 pr-3 pl-1 transition hover:border-line-2">
                  <TokenImage src={c.image} address={c.token} size={24} rounded="rounded-full" />
                  <span translate="no" className="truncate text-[13px] font-semibold">
                    {cleanSymbol(c.symbol ?? "")}
                  </span>
                  <span className="truncate text-[12px] text-muted">{c.token_name}</span>
                </Link>
              }
            />
          </li>
        ))}
      </ul>
      <p className="px-4 py-3 text-[11.5px] text-subtle sm:px-5">{sourceCredit(t, source)}</p>
    </>
  );
}

function Feed() {
  const t = useT();
  const { address } = useAccount();
  const { hasSession, signIn } = useSession();
  const feed = useCallsFeed();
  const sources = useStats().data?.callSources ?? [];
  const [picked, setView] = useState<View | null>(null);
  // while nobody has called a token here, the page opens on the calls from elsewhere
  const view: View = picked ?? (feed.data && !feed.data.length && sources.length ? sources[sources.length - 1] : "all");
  const following = useFollowingCalls(view === "following");
  const user = useUser(view === "hold" ? address : undefined);

  // older pages, kept here and appended as the reader scrolls
  const [older, setOlder] = useState<Call[]>([]);
  const [more, setMore] = useState(true);
  const loading = useRef(false);
  const patchOlder = useCallback((fn: (c: Call) => Call) => setOlder((list) => list.map(fn)), []);

  // refresh the relative times
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 10_000);
    return () => clearInterval(id);
  }, []);

  const all = useMemo(() => {
    const seen = new Set((feed.data ?? []).map((c) => c.id));
    return [...(feed.data ?? []), ...older.filter((c) => !seen.has(c.id))];
  }, [feed.data, older]);

  const held = useMemo(
    () => new Set((user.data?.positions ?? []).filter((p) => p.open && p.balance > 0).map((p) => p.address.toLowerCase())),
    [user.data],
  );
  const heldList = useMemo(() => [...held].sort().slice(0, 200), [held]);
  const heldCalls = useHeldCalls(heldList, view === "hold");

  const base = view === "following" ? (following.data ?? []) : all;
  const list = useMemo(() => {
    if (view === "hot") return [...base].sort((a, b) => (b.likes_hour ?? 0) - (a.likes_hour ?? 0) || b.created_at - a.created_at || b.id - a.id);
    if (view === "hold") return heldCalls.data ?? (user.data ? base.filter((c) => held.has((c.token ?? "").toLowerCase())) : []);
    return base;
  }, [view, base, heldCalls.data, user.data, held]);

  // "N new calls" when the reader is scrolled down and fresh ones land on top
  const top = useRef<HTMLDivElement>(null);
  const newestId = base[0]?.id ?? 0;
  const lastNewest = useRef<number | null>(null);
  const fresh = useRef(new Set<number>());
  const [unseen, setUnseen] = useState(0);
  const scrolledAway = () => (top.current ? top.current.getBoundingClientRect().top < -40 : false);
  useEffect(() => {
    if (!newestId) return;
    const prev = lastNewest.current;
    if (prev !== null && newestId > prev) {
      const added = base.filter((c) => c.id > prev);
      added.forEach((c) => fresh.current.add(c.id));
      if (scrolledAway()) setUnseen((n) => n + added.length);
    }
    lastNewest.current = Math.max(prev ?? 0, newestId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newestId]);
  useEffect(() => {
    lastNewest.current = null;
    setUnseen(0);
  }, [view]);
  useEffect(() => {
    const onScroll = () => !scrolledAway() && setUnseen(0);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // infinite scroll for the whole hall
  const loadOlder = useCallback(async () => {
    const last = all[all.length - 1];
    if (!last || !more || loading.current || (view !== "all" && view !== "hot")) return;
    loading.current = true;
    try {
      const page = await fetchOlderCalls(last.id);
      setOlder((o) => [...o, ...page]);
      if (!page.length) setMore(false);
    } catch {
      // try again on the next scroll
    } finally {
      loading.current = false;
    }
  }, [all, more, view]);
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && loadOlder(), { rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [loadOlder]);

  const needsWallet = (view === "following" || view === "hold") && !address;
  const needsSession = view === "following" && !!address && !hasSession;
  const isLoading = view === "following" ? following.isLoading : view === "hold" ? feed.isLoading || user.isLoading || heldCalls.isLoading : feed.isLoading;
  const isError = view === "following" ? following.isError : view === "hold" ? feed.isError || (user.isError && !user.data) : feed.isError && !feed.data;
  const [signing, setSigning] = useState(false);

  const elsewhere = view === "pump" || view === "gmgn" ? view : null;
  const views: { value: View; label: ReactNode }[] = [
    { value: "all", label: sources.length ? BRAND : t("All") },
    { value: "hot", label: t("Hot 1h") },
    { value: "following", label: t("Following") },
    { value: "hold", label: t("I hold") },
    ...sources.map((s) => ({
      value: s,
      label: (
        <span className="inline-flex items-center gap-1.5">
          <SourceIcon source={s} /> {SOURCE_NAME[s]}
        </span>
      ),
    })),
  ];

  return (
    <section className="panel relative min-w-0">
      <div ref={top} />
      <div className="sticky top-16 z-20 flex items-center justify-between gap-3 rounded-t-[14px] border-b border-line bg-glass px-4 py-3 backdrop-blur-xl sm:px-5">
        <div className="no-scrollbar min-w-0 overflow-x-auto" style={{ scrollbarWidth: "none" }}>
          <Tabs value={view} onChange={setView} items={views} className="*:shrink-0 *:whitespace-nowrap" />
        </div>
        {feed.isFetching && view !== "following" && <span className="size-1.5 shrink-0 rounded-full bg-accent blink" aria-hidden />}
        {unseen > 0 && (
          <button
            type="button"
            onClick={() => {
              top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
              setUnseen(0);
            }}
            className="num absolute top-full left-1/2 mt-2 h-7 -translate-x-1/2 rounded-full bg-accent px-3 text-[11.5px] whitespace-nowrap text-accent-ink shadow-[0_8px_24px_-8px_var(--accent)]"
          >
            {t("{n} new calls", { n: unseen })} ↑
          </button>
        )}
      </div>

      {elsewhere ? (
        <Elsewhere source={elsewhere} />
      ) : needsWallet ? (
        <div className="p-5">
          <Empty
            title={view === "hold" ? t("Calls on tokens you hold") : t("Calls from people you follow")}
            sub={view === "hold" ? t("Connect to see calls on tokens you hold.") : t("Connect to see calls from people you follow.")}
            action={<Button onClick={requestConnect}>{t("Connect")}</Button>}
          />
        </div>
      ) : needsSession ? (
        <div className="p-5">
          <Empty
            title={t("Calls from people you follow")}
            sub={t("Sign a message once to load who you follow. It's free and sends no transaction.")}
            action={
              <Button
                disabled={signing}
                onClick={async () => {
                  setSigning(true);
                  try {
                    await signIn();
                  } catch (e) {
                    toast({ title: t("Couldn't sign in"), body: errMessage(e, t), tone: "error" });
                  } finally {
                    setSigning(false);
                  }
                }}
              >
                {signing ? t("Sign in your wallet…") : t("Sign in")}
              </Button>
            }
          />
        </div>
      ) : isLoading ? (
        <div className="flex flex-col gap-3 p-4 sm:p-5">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-[132px]" />
          ))}
        </div>
      ) : list.length ? (
        <div>
          {list.map((c) => (
            <CallCard key={c.id} call={c} fresh={fresh.current.has(c.id)} patch={patchOlder} />
          ))}
          {(view === "all" || view === "hot") && (
            <div ref={sentinel} className="flex justify-center py-5">
              {more ? (
                <Button variant="ghost" size="sm" onClick={loadOlder}>
                  {t("Load older calls")}
                </Button>
              ) : (
                <span className="label text-[10px] text-subtle">{t("That's every call")}</span>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="p-5">
          <Empty
            title={
              isError
                ? t("Couldn't load calls. Retrying…")
                : view === "following"
                  ? t("No calls yet from people you follow.")
                  : view === "hold"
                    ? t("No calls yet on tokens you hold.")
                    : t("No calls yet.")
            }
            sub={!isError && view === "all" ? t("Open a token you hold and be the first.") : undefined}
            action={
              view === "following" && !isError ? (
                <ButtonLink to="/leaders" variant="outline" size="sm" arrow>
                  {t("Find people to follow")}
                </ButtonLink>
              ) : undefined
            }
          />
        </div>
      )}
      <span className="sr-only" aria-live="polite">
        {unseen ? t("{n} new calls", { n: unseen }) : ""}
      </span>
    </section>
  );
}
