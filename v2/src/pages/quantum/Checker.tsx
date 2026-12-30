import { Link } from "react-router";
import { BRAND } from "@/config/brand";
import { ShieldIcon } from "@/components/token";
import { Button, cx, Eyebrow, TokenImage } from "@/components/ui";
import { useToken } from "@/lib/api";
import { shortAddr } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { STEPS, type Check, type StepId, type StepState } from "@/lib/pq/check";
import { stepName, stepWords, verdictWords, type Mood } from "./words";

// What a check found, step by step, with the verdict on top.

function Mark({ state }: { state: StepState | "wait" | "next" }) {
  const box = "grid size-6 shrink-0 place-items-center rounded-[7px] border";
  if (state === "next") return <span className={cx(box, "border-line bg-panel-2")} />;
  if (state === "wait")
    return (
      <span className={cx(box, "border-accent/50 bg-accent-soft")}>
        <i className="blink size-2 rounded-[2px] bg-accent" />
      </span>
    );
  const tone = state === "ok" ? "border-accent/50 bg-accent-soft text-accent" : state === "bad" ? "border-down/50 bg-down/10 text-down" : "border-line-2 bg-panel-2 text-muted";
  return (
    <span className={cx(box, tone)}>
      <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {state === "ok" ? <path d="M3 8.4 6.4 11.6 13 4.6" /> : state === "bad" ? <path d="M4 4l8 8M12 4l-8 8" /> : <path d="M4 8h8" />}
      </svg>
    </span>
  );
}

const MOOD: Record<Mood, string> = { good: "text-accent", plain: "text-ink", warn: "text-warn", bad: "text-down" };

/** Which steps a finished check never got to are left out: nothing is claimed about them. The vault is a step only once
 *  the token's file names one. */
const shown = (c: Check): StepId[] => STEPS.filter((s) => (c.verdict ? c.steps[s] : s !== "vault" || c.block?.vault));

export function Checker({ check, error, onRetry }: { check: Check; error: string; onRetry: () => void }) {
  const t = useT();
  const { data: tk } = useToken(check.verdict && check.verdict !== "foreign" ? check.token : undefined);
  const v = check.verdict && verdictWords(t, check);
  return (
    <section className="panel frame flex flex-col overflow-hidden" aria-live="polite">
      <div className="flex items-start gap-4 border-b border-line p-4 sm:p-5">
        {tk ? (
          <Link to={`/token/${tk.address}`} className="shrink-0">
            <TokenImage src={tk.image} address={tk.address} size={56} rounded="rounded-[14px]" />
          </Link>
        ) : (
          <span className="grid size-14 shrink-0 place-items-center rounded-[14px] border border-line bg-panel-2">
            <ShieldIcon className={cx("size-7", v ? MOOD[v.mood] : error ? "text-warn" : "blink text-accent")} />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className={cx("display text-[24px] leading-tight sm:text-[28px]", v ? MOOD[v.mood] : "text-ink")}>{v ? v.title : error ? t("Couldn't finish") : t("Checking…")}</div>
          <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted">{v ? v.text : error || t("Each step is worked out in your browser, straight from X Layer.")}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px]">
            {check.name && (
              <span translate="no" className="font-medium text-ink">
                {check.name}
              </span>
            )}
            <span className="num text-subtle">{shortAddr(check.token, 8, 6)}</span>
            {tk && (
              <Link to={`/token/${tk.address}`} className="font-medium text-accent hover:underline">
                {t("Open the token")} →
              </Link>
            )}
          </div>
        </div>
      </div>
      <ol className="flex-1 divide-y divide-line">
        {shown(check).map((id) => {
          const s = check.steps[id];
          const w = s && stepWords(t, id, s, check);
          const state = s ? s.state : check.at === id && !error ? "wait" : "next";
          return (
            <li key={id} className={cx("flex items-start gap-3.5 px-4 py-3 transition-opacity sm:px-5", state === "next" && "opacity-45")}>
              <Mark state={state} />
              <div className="min-w-0 flex-1">
                <div className={cx("text-[14px] font-semibold", s?.state === "bad" ? "text-down" : "text-ink")}>{w?.title ?? stepName(t, id)}</div>
                {w?.text && <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted">{w.text}</p>}
              </div>
              {s && <span className="num mt-0.5 shrink-0 text-[11px] text-subtle">{t("{n} ms", { n: s.ms })}</span>}
            </li>
          );
        })}
      </ol>
      {error ? (
        <div className="border-t border-line px-4 py-3 sm:px-5">
          <Button size="sm" onClick={onRetry}>
            {t("Try again")}
          </Button>
        </div>
      ) : (
        check.verdict === "genuine" && (
          <p className="border-t border-line px-4 py-3 text-[12px] leading-relaxed text-subtle sm:px-5">
            {t("A signature says who launched the token and that nothing about it was changed. It does not say that the token is worth buying.")}
          </p>
        )
      )}
    </section>
  );
}

/** The same place before anything was checked: what the page is for. */
export function CheckIntro({ signed }: { signed: number | undefined }) {
  const t = useT();
  const steps: [string, string][] = [
    [t("At launch"), t("{brand} writes down the token's address, name, image, links and terms, and signs that text. The signature goes into the token's own file, and the link to the file into its contract, for good.", { brand: BRAND })],
    [t("When you check"), t("Your browser asks X Layer what the contract says, writes the text anew and holds the signature against it. X Layer's built-in verifier is asked the same.")],
    [t("What a copy gets"), t("A copy has another address, so the text is another one and the signature falls through. The name and the picture can be copied, the signature can't.")],
  ];
  return (
    <section className="panel frame flex flex-col overflow-hidden">
      <div className="p-4 sm:p-5">
        <Eyebrow>{t("How it works")}</Eyebrow>
        <h2 className="display mt-3 text-[24px] sm:text-[28px]">{t("Paste a token's address to check it.")}</h2>
        <p className="mt-2 text-[13.5px] leading-relaxed text-muted">
          {signed ? t("Launches signed so far: {n}. Until you pick one, try your hand at the sample text: it is signed with the same key.", { n: signed }) : t("Until you have one, try your hand at the sample text: it is signed with the key that signs every launch.")}
        </p>
      </div>
      <ol className="flex-1 divide-y divide-line border-t border-line">
        {steps.map(([title, text], i) => (
          <li key={title} className="flex gap-3.5 px-4 py-4 sm:px-5">
            <span className="num mt-0.5 text-[12px] text-accent">0{i + 1}</span>
            <div>
              <div className="text-[14.5px] font-semibold text-ink">{title}</div>
              <p className="mt-1 text-[13px] leading-relaxed text-muted">{text}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
