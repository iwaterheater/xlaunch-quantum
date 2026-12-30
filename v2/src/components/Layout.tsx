import { Suspense, useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { BRAND, SOCIAL } from "@/config/brand";
import { NETWORK } from "@/config/network";
import { useCoinUsd, useMoney, useStats, useTokens } from "@/lib/api";
import { normalizeAddress } from "@/lib/chain/address";
import { useAccount } from "@/lib/chain/wallet";
import { fmtOkb, fmtUsd } from "@/lib/format";
import { LANGS, useI18n, useT } from "@/lib/i18n";
import { useSheen } from "@/lib/sheen";
import { LogoMark, Wordmark } from "./brand/Mark";
import { Ground } from "./Ground";
import { QuantumGate } from "./quantum";
import { QuantumAlert } from "./QuantumAlert";
import { Toaster } from "./toast";
import { ButtonLink, cx, Skeleton, TokenImage } from "./ui";
import { AccountButton, ConnectDialog, requestConnect, useClickOutside } from "./wallet";

export function Layout() {
  const { pathname, hash } = useLocation();
  useSheen();
  useEffect(() => {
    if (!hash) window.scrollTo(0, 0);
  }, [pathname, hash]);
  // these two run from edge to edge and set their own margins
  const wide = pathname === "/" || pathname === "/quantum";
  return (
    // room at the bottom for the status bar, or on phones and tablets for the tab bar
    // (overflow-x: clip keeps a glow or a scroller's edge from widening the page on phones, and unlike hidden it
    // leaves the sticky header working)
    <div className="flex min-h-dvh flex-col overflow-x-clip pb-[calc(4rem+env(safe-area-inset-bottom))] lg:pb-10">
      <Ground />
      <Nav />
      <main className={cx("flex-1", !wide && "mx-auto w-full max-w-[1680px] px-4 pt-7 sm:px-6")}>
        <Suspense fallback={<PageLoading />}>
          <Outlet />
        </Suspense>
      </main>
      <Footer />
      <StatusBar />
      <TabBar />
      <ConnectDialog />
      <QuantumGate />
      <Toaster />
    </div>
  );
}

export function PageLoading() {
  return (
    <div className="mx-auto grid max-w-[1680px] gap-4 px-4 pt-6 sm:px-6">
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-[320px]" />
      <div className="grid gap-4 md:grid-cols-3">
        <Skeleton className="h-40" />
        <Skeleton className="h-40" />
        <Skeleton className="h-40" />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- nav
function useLinks() {
  const t = useT();
  return [
    { to: "/tokens", label: t("Tokens") },
    { to: "/leaders", label: t("Leaders") },
    { to: "/calls", label: t("Calls") },
    { to: "/quantum", label: t("Quantum"), live: true },
    { to: "/docs", label: t("Docs") },
  ];
}

/** A pane that floats over the page, clear of its edges. */
function Nav() {
  const t = useT();
  const links = useLinks();
  const [menu, setMenu] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => {
    setMenu(false);
  }, [pathname]);

  return (
    <header className="pointer-events-none sticky top-0 z-40 px-2.5 pt-2.5 sm:px-4 sm:pt-3">
      <div data-sheen className="glass-bar pointer-events-auto mx-auto max-w-[1660px] rounded-[16px]">
        <div className="flex h-14 items-center gap-3 px-3 sm:px-4 lg:gap-5">
          <Link to="/" className="flex shrink-0 items-center gap-2 text-ink" aria-label={BRAND}>
            <LogoMark size={30} />
            <Wordmark className="text-[19px]" />
          </Link>
          <nav className="hidden items-center gap-0.5 lg:flex">
            {links.map((l) => (
              <NavLink
                key={l.to}
                to={l.to}
                className={({ isActive }) =>
                  cx(
                    "relative rounded-full px-3 py-1.5 text-[13.5px] font-medium tracking-[-0.012em] transition",
                    isActive ? "bg-ink/10 text-ink shadow-[inset_0_1px_0_rgba(248,249,248,0.12)]" : "text-muted hover:text-ink",
                  )
                }
              >
                {l.label}
                {l.live && <i className="blink absolute top-1.5 right-1 size-[5px] bg-accent" />}
              </NavLink>
            ))}
          </nav>
          <div className="flex min-w-0 flex-1 justify-end md:justify-center">
            <Search />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <ButtonLink to="/create" size="sm" className="h-9 max-sm:hidden">
              + {t("Launch")}
            </ButtonLink>
            <LangMenu />
            <AccountButton />
            <button
              onClick={() => setMenu((m) => !m)}
              aria-label={t("Menu")}
              aria-expanded={menu}
              className="grid size-9 place-items-center rounded-full border border-line-2 text-ink lg:hidden"
            >
              {menu ? "✕" : "☰"}
            </button>
          </div>
        </div>
        {menu && (
          <div className="border-t border-line px-4 py-3 lg:hidden">
            <nav className="flex flex-col">
              {links.map((l) => (
                <NavLink
                  key={l.to}
                  to={l.to}
                  className={({ isActive }) =>
                    cx("flex h-12 items-center justify-between border-b border-line text-[15px] font-medium", isActive ? "text-accent" : "text-ink")
                  }
                >
                  {l.label} <span className="text-subtle">→</span>
                </NavLink>
              ))}
            </nav>
            <ButtonLink to="/create" className="mt-3 w-full" size="lg">
              + {t("Launch a token")}
            </ButtonLink>
            <MobileLangs />
            <div className="mt-4 flex flex-wrap gap-1.5 border-t border-line pt-3 text-[11.5px] text-muted">
              <StatusChips />
            </div>
          </div>
        )}
      </div>
      <QuantumAlert />
    </header>
  );
}

function Search() {
  const t = useT();
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const ref = useClickOutside(open, () => setOpen(false));
  const term = q.trim();
  const money = useMoney();
  const { data, isFetching } = useTokens({ sort: "mcap", q: term, limit: 6 }, { enabled: term.length > 0, refetchInterval: false });

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.key === "/" || (e.key === "k" && (e.metaKey || e.ctrlKey))) && !/input|textarea/i.test((e.target as HTMLElement).tagName)) {
        e.preventDefault();
        document.getElementById("site-search")?.focus();
      }
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, []);

  const go = (to: string) => {
    setOpen(false);
    setQ("");
    nav(to);
  };

  return (
    <div ref={ref} className="relative hidden w-full max-w-[380px] md:block">
      <label className="flex h-9 items-center gap-2 rounded-full border border-line bg-bg/45 px-3 shadow-[inset_0_1px_2px_rgba(0,0,0,0.4)] transition focus-within:border-accent">
        <svg viewBox="0 0 24 24" className="size-3.5 text-subtle" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input
          id="site-search"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && term) {
              const address = normalizeAddress(term);
              if (address) go(`/token/${address}`);
              else if (data?.[0]) go(`/token/${data[0].address}`);
              else go(`/tokens?q=${encodeURIComponent(term)}`);
            }
          }}
          placeholder={t("Search name, ticker or address")}
          className="h-full min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-subtle"
        />
        <kbd className="hidden rounded border border-line-2 px-1.5 font-mono text-[10px] text-subtle lg:inline">/</kbd>
      </label>
      {open && term && (
        <div className="panel rise absolute inset-x-0 z-50 mt-2 overflow-hidden p-1.5">
          {isFetching && !data?.length ? (
            <div className="label px-3 py-3">{t("Searching…")}</div>
          ) : data?.length ? (
            data.map((tk) => (
              <button
                key={tk.address}
                onClick={() => go(`/token/${tk.address}`)}
                className="flex w-full items-center gap-3 rounded-[8px] px-2 py-2 text-left hover:bg-panel-2"
              >
                <TokenImage src={tk.image} address={tk.address} size={30} rounded="rounded-[8px]" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{tk.symbol}</span>
                  <span className="block truncate text-[11.5px] text-muted">{tk.name}</span>
                </span>
                <span className="num text-[11.5px] text-muted">{money(tk.mcap)}</span>
              </button>
            ))
          ) : (
            <div className="px-3 py-3 text-[13px] text-muted">{t("Nothing found")}</div>
          )}
        </div>
      )}
    </div>
  );
}

function LangMenu() {
  const { lang, setLang, t } = useI18n();
  const [open, setOpen] = useState(false);
  const ref = useClickOutside(open, () => setOpen(false));
  return (
    <div ref={ref} className="relative hidden sm:block">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label={t("Language")}
        aria-expanded={open}
        className="grid h-9 min-w-9 place-items-center rounded-full border border-line-2 px-2 font-mono text-[11px] tracking-[0.1em] text-muted uppercase hover:text-ink"
      >
        {lang}
      </button>
      {open && (
        <div className="panel rise absolute right-0 z-50 mt-2 w-44 p-1.5">
          {LANGS.map((l) => (
            <button
              key={l.code}
              onClick={() => {
                setLang(l.code);
                setOpen(false);
              }}
              className={cx(
                "flex h-9 w-full items-center justify-between rounded-[8px] px-3 text-[13px] hover:bg-panel-2",
                l.code === lang ? "text-accent" : "text-ink",
              )}
            >
              {l.name}
              <span className="font-mono text-[10px] text-subtle uppercase">{l.code}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function MobileLangs() {
  const { lang, setLang } = useI18n();
  return (
    <div className="mt-3 flex flex-wrap gap-1.5 sm:hidden">
      {LANGS.map((l) => (
        <button
          key={l.code}
          onClick={() => setLang(l.code)}
          className={cx("h-8 rounded-full border px-2.5 text-[12px]", l.code === lang ? "border-accent text-accent" : "border-line-2 text-muted")}
        >
          {l.name}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- status bar
function StatusBar() {
  return (
    <footer className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-glass backdrop-blur-xl max-lg:hidden">
      <div className="no-scrollbar mx-auto flex h-10 max-w-[1680px] items-center gap-1.5 overflow-x-auto px-4 text-[11.5px] text-muted sm:px-6">
        <StatusChips bar />
      </div>
    </footer>
  );
}

/** The network's state, links and OKB's price: in the status bar on wide screens, at the end of the menu on phones and
 *  tablets. */
function StatusChips({ bar = false }: { bar?: boolean }) {
  const t = useT();
  const { data: s, isError } = useStats();
  const coinUsd = useCoinUsd();
  // A block comes every second. A minute and a half without a new one: our copy of the chain has fallen behind.
  const age = s ? Date.now() / 1000 - s.headAt : 0;
  const state = isError ? "offline" : !s ? "connecting" : age > 90 ? "syncing" : "live";
  const dot = { live: "bg-up", syncing: "bg-warn", offline: "bg-down", connecting: "bg-subtle" }[state];
  const label = { live: t("Live"), syncing: t("Syncing"), offline: t("Offline"), connecting: t("Connecting") }[state];
  const chip = "flex h-6 items-center gap-1.5 whitespace-nowrap rounded-[6px] border border-line px-2";
  return (
    <>
      <span className={cx(chip, "text-ink")}>
        <i className={cx("size-1.5", dot, state === "live" && "blink")} />
        {label}
      </span>
      <span className={chip}>
        <img src="/brand/xlayer.png" alt="" className="size-3.5 rounded-[3px]" />
        {NETWORK.name}
      </span>
      {s && (
        <>
          <span className={chip}>
            {t("Block")} <b className="num font-medium text-ink">{s.headBlock.toLocaleString("en-US")}</b>
          </span>
          <span className={cx(chip, "hidden sm:flex")}>
            {t("24h vol")} <b className="num font-medium text-ink">{coinUsd ? fmtUsd(s.volume24h * coinUsd) : fmtOkb(s.volume24h, 2)}</b>
          </span>
        </>
      )}
      <Link to="/quantum" className={cx(chip, "border-accent/30 text-accent hover:border-accent")}>
        ML-DSA-65
      </Link>
      <span className={cx("flex flex-wrap items-center gap-1.5", bar && "ml-auto")}>
        <a href={NETWORK.explorer} target="_blank" rel="noreferrer" className={cx(chip, "hover:text-ink")}>
          {t("Explorer")} ↗
        </a>
        <Link to="/docs" className={cx(chip, "hover:text-ink")}>
          {t("Docs")}
        </Link>
        <a href={SOCIAL.x} target="_blank" rel="noreferrer" className={cx(chip, "hover:text-ink")} aria-label="X">
          𝕏 ↗
        </a>
        {coinUsd ? (
          <span className={cx(chip, "text-ink")}>
            {NETWORK.symbol} <b className="num font-medium">{fmtUsd(coinUsd)}</b>
          </span>
        ) : null}
      </span>
    </>
  );
}

// ---------------------------------------------------------------- tab bar (phones and tablets)
const ICON = "size-[22px]";
const icons = {
  home: (
    <svg viewBox="0 0 24 24" className={ICON} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
      <path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1Z" />
    </svg>
  ),
  tokens: (
    <svg viewBox="0 0 24 24" className={ICON} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.6" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6" />
    </svg>
  ),
  quantum: (
    <svg viewBox="0 0 24 24" className={ICON} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3 5 5.6v5.7c0 4.5 2.9 8 7 9.7 4.1-1.7 7-5.2 7-9.7V5.6L12 3Z" />
      <path d="m8.8 12 2.3 2.3 4.2-4.5" />
    </svg>
  ),
  profile: (
    <svg viewBox="0 0 24 24" className={ICON} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
      <circle cx="12" cy="8.5" r="3.8" />
      <path d="M4.5 20c1.2-3.6 4-5.4 7.5-5.4s6.3 1.8 7.5 5.4" />
    </svg>
  ),
};

/** The phone's tab bar: home, the tokens, launching (in the middle, raised), the quantum page and your profile. The
 *  rest of the site (leaders, calls, docs, language, the network's state) is in the menu up top. */
function TabBar() {
  const t = useT();
  const { isConnected } = useAccount();
  const tab = "relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[10.5px] font-medium transition-colors";
  const cls = ({ isActive }: { isActive: boolean }) => cx(tab, isActive ? "text-ink" : "text-muted active:text-ink");
  const item = (to: string, icon: ReactNode, text: string, end = false) => (
    <NavLink to={to} end={end} className={cls}>
      {({ isActive }) => (
        <>
          {isActive && <i className="absolute top-0 h-0.5 w-7 rounded-full bg-accent" />}
          {icon}
          <span className="max-w-full truncate px-0.5">{text}</span>
        </>
      )}
    </NavLink>
  );
  return (
    <nav aria-label={t("Menu")} className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-glass pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden">
      <div className="mx-auto flex h-16 max-w-[560px] items-stretch px-1">
        {item("/", icons.home, t("Home"), true)}
        {item("/tokens", icons.tokens, t("Tokens"))}
        <NavLink to="/create" className={({ isActive }) => cx(tab, isActive ? "text-ink" : "text-muted")}>
          <span className="bg-grad -mt-6 mb-0.5 grid size-[52px] place-items-center rounded-full border-4 border-bg text-grad-ink shadow-[0_8px_24px_-6px_var(--grad-glow)]">
            <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </span>
          <span className="max-w-full truncate px-0.5">{t("Launch")}</span>
        </NavLink>
        {item("/quantum", icons.quantum, t("Quantum"))}
        {isConnected ? (
          item("/profile", icons.profile, t("Profile"))
        ) : (
          // no wallet yet: the profile tab connects one
          <button type="button" onClick={requestConnect} className={cx(tab, "text-muted active:text-ink")}>
            {icons.profile}
            <span className="max-w-full truncate px-0.5">{t("Profile")}</span>
          </button>
        )}
      </div>
    </nav>
  );
}

// ---------------------------------------------------------------- footer
function Footer() {
  const t = useT();
  return (
    <footer className="mx-auto mt-16 w-full max-w-[1680px] px-4 pb-8 sm:px-6">
      <div className="panel px-5 py-7 sm:px-8">
        <div className="flex flex-wrap items-start justify-between gap-8">
          <div className="max-w-[380px]">
            <Link to="/" className="inline-flex items-center gap-2">
              <LogoMark size={28} />
              <Wordmark className="text-[18px]" />
            </Link>
            <p className="mt-3 text-[13px] leading-relaxed text-muted">
              {t("Launch a token on X Layer: liquidity locked from the first block, dividends for holders if you want them, and a signature a quantum computer can't forge.")}
            </p>
          </div>
          <FooterCol
            title={t("Trade")}
            links={[
              ["/tokens", t("Tokens")],
              ["/create", t("Launch")],
              ["/leaders", t("Leaders")],
              ["/calls", t("Calls")],
            ]}
          />
          <FooterCol
            title={t("Creators")}
            links={[
              ["/claim", t("Claim fees")],
              ["/quantum", t("Quantum signatures")],
              ["/docs#cto", t("Community takeover")],
            ]}
          />
          <FooterCol
            title={t("About")}
            links={[
              ["/docs", t("Docs")],
              ["/terms", t("Terms")],
              ["/privacy", t("Privacy")],
              [NETWORK.explorer, t("Explorer")],
              [SOCIAL.x, "X"],
            ]}
          />
        </div>
        <div className="rule-dash my-7" />
        <p className="max-w-[1100px] text-[11.5px] leading-[1.7] text-subtle">
          {t(
            "{brand} is software for reaching smart contracts on {network}. {brand} never holds your funds or the keys to your wallet, can't reverse a transaction, and is not a bank, broker, exchange, custodian or adviser. Nothing here is financial, legal or tax advice. Anyone can launch a token: {brand} doesn't check them, and a token being listed or ranked is not a recommendation. Tokens swing hard, can lose all their value and may find no buyers. Your trades, your wallet and following the law where you live are your responsibility. Not available in restricted regions.",
            { brand: BRAND, network: NETWORK.name },
          )}
        </p>
        <p className="mt-4 text-[11.5px] text-subtle">
          © {new Date().getFullYear()} {BRAND}
        </p>
      </div>
    </footer>
  );
}

function FooterCol({ title, links }: { title: string; links: [string, ReactNode][] }) {
  return (
    <div>
      <div className="label mb-3">{title}</div>
      <ul className="flex flex-col gap-2 text-[13.5px]">
        {links.map(([to, label]) => (
          <li key={to}>
            {/^https?:/.test(to) ? (
              <a href={to} target="_blank" rel="noreferrer" className="text-muted hover:text-ink">
                {label} ↗
              </a>
            ) : (
              <Link to={to} className="text-muted hover:text-ink">
                {label}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

