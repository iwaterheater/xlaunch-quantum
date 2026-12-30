import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { BRAND } from "@/config/brand";
import { NETWORK } from "@/config/network";
import { Button, cx, Eyebrow } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { useTitle } from "@/lib/title";
import { DOC_ALIASES, useDocs, type DocGroup, type DocSection } from "./docs/content";

// The docs: a guide for traders and creators, then the developer reference. Searchable, with a sticky
// table of contents that follows the section you are reading.

/** Lower case, without accents: "comision" finds "comisión", "vi" finds "ví". */
const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replaceAll("đ", "d");

export default function Docs() {
  const t = useT();
  useTitle(t("Docs"));
  const groups = useDocs();
  const all = useMemo(() => groups.flatMap((g) => g.sections.map((s) => ({ ...s, group: g.title }))), [groups]);
  const ids = all.map((s) => s.id).join(",");
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(all[0]?.id ?? "");
  const search = useRef<HTMLInputElement>(null);

  const matches = (s: DocSection) => {
    const q = plain(query.trim());
    return !q || plain(s.title).includes(q) || plain(s.keywords).includes(q);
  };

  // ⌘K / Ctrl+K, or "/" outside a field, focuses the search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const inField = (e.target as HTMLElement | null)?.closest?.("input, textarea, [contenteditable]");
      if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !inField)) {
        e.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The active section is the topmost one in the upper part of the viewport.
  useEffect(() => {
    const els = ids
      .split(",")
      .map((id) => document.getElementById(id))
      .filter((x): x is HTMLElement => !!x);
    const io = new IntersectionObserver(
      (entries) => {
        const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setActive(top.target.id);
      },
      { rootMargin: "-90px 0px -65% 0px" },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [ids]);

  // A link with #section (or an old section name) lands on it.
  useEffect(() => {
    const raw = decodeURIComponent(location.hash.slice(1));
    const id = DOC_ALIASES[raw] ?? raw;
    if (!id) return;
    const timer = setTimeout(() => document.getElementById(id)?.scrollIntoView(), 60);
    return () => clearTimeout(timer);
  }, []);

  const go = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    history.replaceState(null, "", `#${id}`);
  };

  const anyMatch = all.some(matches);
  const toc = (
    <nav className="space-y-3" aria-label={t("Contents")}>
      {groups.map((g) => {
        const list = g.sections.filter(matches);
        if (!list.length) return null;
        return (
          <div key={g.title}>
            <div className="label mb-1 px-2.5 text-[9.5px]">{g.title}</div>
            <ul>
              {list.map((s) => (
                <li key={s.id}>
                  <a
                    href={`#${s.id}`}
                    onClick={(e) => {
                      e.preventDefault();
                      go(s.id);
                    }}
                    title={s.title}
                    className={cx(
                      "flex items-center gap-2 rounded-[7px] px-2.5 py-[2px] text-[12.5px] leading-[1.3] transition",
                      active === s.id ? "bg-accent-soft text-accent" : "text-muted hover:bg-panel-2 hover:text-ink",
                    )}
                  >
                    <i className={cx("inline-block size-1 shrink-0 rotate-45 transition", active === s.id ? "bg-accent" : "bg-line-2")} aria-hidden />
                    <span className="min-w-0">{s.title}</span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {!anyMatch && <p className="px-3 text-[13px] text-muted">{t("Nothing matches.")}</p>}
    </nav>
  );

  const current: DocGroup | undefined = groups.find((g) => g.sections.some((s) => s.id === active));

  return (
    <div className="pb-24">
      <header className="relative overflow-hidden border-b border-line pb-8">
        <div className="bg-lattice fade-y pointer-events-none absolute inset-0 opacity-60" />
        <div className="relative">
          <Eyebrow>
            {BRAND} · {t("Documentation")}
          </Eyebrow>
          <h1 className="display rise mt-4 text-[clamp(32px,4vw,56px)]">{t("Docs")}</h1>
          <p className="mt-3 max-w-[620px] text-[15px] text-muted">
            {t("Everything about the launchpad, in one place.")}{" "}
            <span className="num text-[13px] text-subtle">
              {NETWORK.name} · {t("Chain ID")} {NETWORK.chainId}
            </span>
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button onClick={() => go("lifecycle")} arrow>
              {t("Life of a token")}
            </Button>
            <Button variant="outline" onClick={() => go("quantum")}>
              {t("Quantum signatures")}
            </Button>
            <Button variant="outline" onClick={() => go("contracts")}>
              {t("For developers")}
            </Button>
          </div>
        </div>
      </header>

      <div className="mt-8 grid gap-8 lg:grid-cols-[240px_minmax(0,1fr)] xl:grid-cols-[240px_minmax(0,1fr)_200px]">
        <aside className="no-scrollbar lg:sticky lg:top-[84px] lg:max-h-[calc(100vh-128px)] lg:self-start lg:overflow-y-auto">
          <div className="relative mb-3">
            <input
              ref={search}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  const first = all.find(matches);
                  if (first) go(first.id);
                }
                if (e.key === "Escape") setQuery("");
              }}
              placeholder={t("Search docs")}
              aria-label={t("Search docs")}
              className="h-8 w-full rounded-full border border-line bg-panel-2 pr-12 pl-3.5 text-[13px] text-ink outline-none placeholder:text-subtle focus:border-accent/60 focus:bg-panel"
            />
            <kbd className="pointer-events-none absolute top-1/2 right-2.5 hidden -translate-y-1/2 rounded-[5px] border border-line bg-panel px-1.5 py-0.5 font-mono text-[10.5px] text-muted sm:block">⌘K</kbd>
          </div>
          <div className="hidden lg:block">{toc}</div>
          <details className="panel lg:hidden">
            <summary className="label cursor-pointer px-4 py-3 text-ink">{t("Contents")}</summary>
            <div className="border-t border-line p-2">{toc}</div>
          </details>
        </aside>

        <article className="min-w-0 max-w-[800px]">
          {groups.map((g, gi) => (
            <Fragment key={g.title}>
              <div className={cx("border-b border-line pb-4", gi > 0 && "mt-16")}>
                <div className="label text-accent">{g.title}</div>
                <div className="display mt-1.5 text-[24px]">{g.tagline}</div>
              </div>
              {g.sections.map((s) => (
                <section key={s.id} id={s.id} className={cx("scroll-mt-[88px] pt-9 transition-opacity", !matches(s) && "opacity-40")}>
                  <h2 className="group flex items-center gap-2 text-[21px] font-semibold tracking-tight text-ink">
                    {s.title}
                    <a
                      href={`#${s.id}`}
                      onClick={(e) => {
                        e.preventDefault();
                        go(s.id);
                      }}
                      className="font-mono text-[15px] text-subtle opacity-0 transition group-hover:opacity-100 hover:text-accent focus:opacity-100"
                      aria-label={t("Link to this section")}
                    >
                      #
                    </a>
                  </h2>
                  {s.body}
                </section>
              ))}
            </Fragment>
          ))}
        </article>

        <aside className="hidden xl:sticky xl:top-[88px] xl:block xl:self-start">
          <div className="label mb-2 text-[10px]">{t("On this page")}</div>
          {current && (
            <ul className="space-y-1 border-l border-line">
              {current.sections.map((s) => (
                <li key={s.id}>
                  <a
                    href={`#${s.id}`}
                    onClick={(e) => {
                      e.preventDefault();
                      go(s.id);
                    }}
                    className={cx(
                      "-ml-px block border-l-2 py-0.5 pl-3 text-[12.5px] transition",
                      active === s.id ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink",
                    )}
                  >
                    {s.title}
                  </a>
                </li>
              ))}
            </ul>
          )}
          <button type="button" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })} className="label mt-4 text-[10px] hover:text-ink">
            ↑ {t("Back to top")}
          </button>
        </aside>
      </div>
    </div>
  );
}
