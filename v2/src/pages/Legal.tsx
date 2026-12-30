import { useEffect, useState } from "react";
import { Link } from "react-router";
import { BRAND } from "@/config/brand";
import { NETWORK } from "@/config/network";
import { cx, Eyebrow } from "@/components/ui";
import { useI18n } from "@/lib/i18n";
import { useTitle } from "@/lib/title";
import { CONTACT, OPERATOR, PRIVACY, SITE, TERMS, type Block } from "./legal/text";

// Terms of Service and Privacy Policy. The text lives in legal/text.ts; every string goes through t()
// (translations are added separately), and a reader of a translation can switch to the English original.

export default function Legal({ kind }: { kind: "terms" | "privacy" }) {
  const { lang, t } = useI18n();
  const [english, setEnglish] = useState(false);
  const doc = kind === "privacy" ? PRIVACY : TERMS;
  // English mode shows the original text; otherwise each string is looked up in the dictionary.
  const tr = (s: string) => (english ? s : t(s));

  const fixed: Record<string, string> = {
    brand: BRAND,
    company: OPERATOR.company || BRAND,
    network: NETWORK.name,
    site: SITE,
    contact: CONTACT,
  };
  const sub = (s: string, vars: Record<string, string>) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? vars[k] : m));
  const vars: Record<string, string> = {
    ...fixed,
    law: sub(tr(OPERATOR.law), fixed),
    courts: sub(tr(OPERATOR.courts), fixed),
    regions: sub(tr(OPERATOR.regions), fixed),
    effective: tr(OPERATOR.effective),
  };
  const fill = (s: string) => sub(tr(s), vars);

  const title = fill(doc.title);
  useTitle(title);
  const anchor = (i: number) => `${kind}-${i + 1}`;

  // A link to #terms-5 or #privacy-2 lands on that section.
  useEffect(() => {
    const id = decodeURIComponent(location.hash.slice(1));
    if (!id) return;
    const timer = setTimeout(() => document.getElementById(id)?.scrollIntoView(), 60);
    return () => clearTimeout(timer);
  }, [kind]);

  const go = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    history.replaceState(null, "", `#${id}`);
  };

  const toc = (
    <ol className="space-y-0.5">
      {doc.sections.map((s, i) => {
        const h = fill(s.h);
        const m = /^(\d+)\.\s*(.*)$/.exec(h);
        return (
          <li key={s.h}>
            <a
              href={`#${anchor(i)}`}
              onClick={(e) => {
                e.preventDefault();
                go(anchor(i));
              }}
              className="flex gap-2.5 rounded-[8px] px-3 py-1.5 text-[13px] text-muted transition hover:bg-panel-2 hover:text-ink"
            >
              <span className="num w-5 shrink-0 text-[11px] text-subtle">{m ? m[1].padStart(2, "0") : i + 1}</span>
              <span className="min-w-0">{m ? m[2] : h}</span>
            </a>
          </li>
        );
      })}
    </ol>
  );

  const block = (b: Block, i: number) =>
    typeof b === "string" ? (
      <p key={i} className="my-3 text-[15px] leading-[1.75] text-muted">
        {fill(b)}
      </p>
    ) : (
      <ul key={i} className="my-3 space-y-2">
        {b.map((item, j) => (
          <li key={j} className="flex gap-3 text-[15px] leading-[1.7] text-muted">
            <i className="mt-[0.68em] inline-block size-1.5 shrink-0 rotate-45 bg-accent" aria-hidden />
            <span className="min-w-0">{fill(item)}</span>
          </li>
        ))}
      </ul>
    );

  return (
    <div className="pb-24">
      <header className="relative overflow-hidden border-b border-line pb-8">
        <div className="bg-lattice fade-y pointer-events-none absolute inset-0 opacity-60" />
        <div className="relative">
          <Eyebrow>
            {BRAND} · {kind === "privacy" ? t("Privacy") : t("Terms")}
          </Eyebrow>
          <h1 className="display rise mt-4 text-[clamp(32px,4vw,56px)]" lang={english ? "en" : undefined}>
            {title}
          </h1>
          <p className="label mt-4 text-[10.5px]">
            {tr("Effective {date}").replace("{date}", vars.effective)}
          </p>
        </div>
      </header>

      <div className="mt-8 grid gap-8 lg:grid-cols-[240px_minmax(0,760px)]">
        <aside className="lg:sticky lg:top-[88px] lg:max-h-[calc(100vh-150px)] lg:self-start lg:overflow-y-auto no-scrollbar">
          <div className="hidden lg:block">
            <div className="label mb-2 px-3 text-[10px]">{t("Contents")}</div>
            {toc}
            <Link to={kind === "privacy" ? "/terms" : "/privacy"} className="label mt-5 block px-3 text-[10px] hover:text-accent">
              {kind === "privacy" ? t("Terms of Service") : t("Privacy Policy")} →
            </Link>
          </div>
          <details className="panel lg:hidden">
            <summary className="label cursor-pointer px-4 py-3 text-ink">{t("Contents")}</summary>
            <div className="border-t border-line p-2">{toc}</div>
          </details>
        </aside>

        <article className="min-w-0" lang={english ? "en" : undefined}>
          {lang !== "en" && (
            <div lang={lang} className="panel mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3.5 text-[14px] leading-relaxed text-muted">
              <span className="min-w-[220px] flex-1">
                {t("This is a translation, provided for convenience. Where it differs from the English version, the English version applies.")}
              </span>
              <button
                type="button"
                onClick={() => setEnglish(!english)}
                className="shrink-0 font-mono text-[11px] tracking-[0.08em] text-ink uppercase underline decoration-line-2 underline-offset-4 hover:text-accent hover:decoration-accent"
              >
                {english ? t("Back to the translation") : t("Read the English version")}
              </button>
            </div>
          )}

          <p className="text-[16px] leading-[1.75] text-ink">{fill(doc.intro)}</p>

          {doc.sections.map((s, i) => {
            const h = fill(s.h);
            const m = /^(\d+)\.\s*(.*)$/.exec(h);
            return (
              <section key={s.h} id={anchor(i)} className={cx("scroll-mt-[88px] border-t border-line pt-7", i === 0 ? "mt-8" : "mt-9")}>
                <h2 className="flex items-baseline gap-3 text-[19px] font-semibold tracking-tight text-ink">
                  <span className="num text-[13px] text-accent">{m ? m[1].padStart(2, "0") : i + 1}</span>
                  <span>{m ? m[2] : h}</span>
                </h2>
                {s.body.map(block)}
              </section>
            );
          })}

          <p className="mt-12 border-t border-line pt-6 text-[14px] text-muted" lang={lang}>
            {kind === "privacy" ? (
              <Link to="/terms" className="font-medium text-ink underline decoration-line-2 underline-offset-4 hover:text-accent">
                {t("Terms")}
              </Link>
            ) : (
              <Link to="/privacy" className="font-medium text-ink underline decoration-line-2 underline-offset-4 hover:text-accent">
                {t("Privacy")}
              </Link>
            )}
          </p>
        </article>
      </div>
    </div>
  );
}
