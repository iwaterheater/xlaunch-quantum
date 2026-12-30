import type { ReactNode } from "react";
import { Link } from "react-router";
import { BRAND } from "@/config/brand";
import { explorerUrl, NETWORK } from "@/config/network";
import { VAULT_FACTORY } from "@/config/quantum";
import { Copy, cx, SectionHead } from "@/components/ui";
import { fmtInt, shortAddr, shortDate } from "@/lib/format";
import { useT } from "@/lib/i18n";
import type { QuantumInfo } from "@/lib/pq/check";
import { PQ_KEY_BYTES, PQ_PRECOMPILE, PQ_SIG_BYTES } from "@/lib/pq/statement";

/** What the signatures protect and what they don't, side by side. */
export function Limits() {
  const t = useT();
  const yes = [
    t("Who launched a token: nobody can pass a copy off as an {brand} launch.", { brand: BRAND }),
    t("What was launched: a changed name, picture, link or fee shows at once."),
    t("Your name on the site, once your wallet has a quantum key."),
    ...(VAULT_FACTORY ? [t("Tokens in your vault: they move only with your quantum key.")] : []),
  ];
  const no = [
    t("Your wallet itself: its OKB and tokens are as safe as any wallet's, no safer."),
    t("The pools and {network} as a whole: they still run on today's cryptography.", { network: NETWORK.name }),
    t("The price: a signed token can lose all of its value like any other."),
  ];
  return (
    <section>
      <SectionHead eyebrow={t("Plainly")} title={t("What it protects, and what it doesn't.")} sub={t("No quantum computer can break a wallet today. When one can, it matters which things were ready.")} />
      <div className="grid gap-4 md:grid-cols-2">
        <Side tone="yes" title={t("Protected")} items={yes} />
        <Side tone="no" title={t("Not protected")} items={no} />
      </div>
    </section>
  );
}

function Side({ tone, title, items }: { tone: "yes" | "no"; title: string; items: string[] }) {
  return (
    <div className={cx("panel p-4 sm:p-5", tone === "yes" && "frame")}>
      <h3 className={cx("display text-[20px]", tone === "yes" ? "text-accent" : "text-ink")}>{title}</h3>
      <ul className="mt-3 space-y-2.5">
        {items.map((x) => (
          <li key={x} className="flex gap-3 text-[14px] leading-relaxed text-ink/85">
            <svg viewBox="0 0 16 16" className={cx("mt-[5px] size-3.5 shrink-0", tone === "yes" ? "text-accent" : "text-subtle")} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d={tone === "yes" ? "M3 8.4 6.4 11.6 13 4.6" : "M4 8h8"} />
            </svg>
            {x}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The numbers and addresses, for those who want to check without this page. */
export function Technical({ info }: { info: QuantumInfo | undefined }) {
  const t = useT();
  const rows: [string, ReactNode][] = [
    [t("Algorithm"), <span key="a">ML-DSA-65 · FIPS 204</span>],
    [t("Sizes"), t("key {k} bytes, signature {s} bytes", { k: fmtInt(PQ_KEY_BYTES), s: fmtInt(PQ_SIG_BYTES) })],
    [
      t("X Layer's verifier"),
      <span key="p" className="inline-flex flex-wrap items-center gap-x-3">
        <Copy text={PQ_PRECOMPILE}>{shortAddr(PQ_PRECOMPILE, 10, 6)}</Copy>
        <a href={explorerUrl.address(PQ_PRECOMPILE)} target="_blank" rel="noreferrer" className="text-muted hover:text-ink">
          {t("Explorer")} ↗
        </a>
      </span>,
    ],
    ...(info?.keys ?? []).map((k): [string, ReactNode] => [
      k.until ? t("{brand}'s key until {date}", { brand: BRAND, date: shortDate(k.until) }) : t("{brand}'s key", { brand: BRAND }),
      <span key={k.fingerprint} className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
        <Copy text={k.fingerprint}>{shortAddr(k.fingerprint, 10, 8)}</Copy>
        <Copy text={k.public_key} className="text-muted">
          {t("whole key")}
        </Copy>
        <span className="text-subtle">{t("since {date}", { date: shortDate(k.since) })}</span>
      </span>,
    ]),
  ];
  return (
    <section>
      <SectionHead
        eyebrow={t("Under the hood")}
        title={t("Check it without us.")}
        sub={t("Everything a check needs is public: the text, the key, the signature, and a verifier that is part of the network.")}
        right={
          <Link to="/docs#quantum" className="text-[13.5px] font-medium text-accent hover:underline">
            {t("How the signed text is built")} →
          </Link>
        }
      />
      <dl className="panel divide-y divide-line">
        {rows.map(([k, v]) => (
          <div key={k} className="grid gap-1 px-4 py-3 text-[13.5px] sm:grid-cols-[240px_minmax(0,1fr)] sm:px-5">
            <dt className="text-muted">{k}</dt>
            <dd className="num min-w-0 text-[12.5px] text-ink">{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
