import { useEffect, useMemo, useRef, useState } from "react";
import { SignatureStrip } from "@/components/quantum";
import { Button, Copy, cx, Eyebrow } from "@/components/ui";
import { shortAddr } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { verify } from "@/lib/pq/mldsa";
import { verifyOnChain } from "@/lib/pq/precompile";
import { fingerprintOf, fromBase64, PQ_KEY_BYTES, PQ_SIG_BYTES } from "@/lib/pq/statement";
import { textPrint } from "../create/PermitCard";

// The signed text on a bench: change a letter and see the signature stop fitting. Your browser answers at every
// keystroke, X Layer's own verifier once you pause.

export interface Signed {
  text: string;
  /** base64 */
  key: string;
  sig: string;
}
type Answer = { ok: boolean; ms: number } | "wait" | "silent";

/** Checks `text` against the signature here and on X Layer; the network is asked once the text rests. */
function useAnswers(s: Signed | undefined, text: string) {
  const [here, setHere] = useState<Answer>("wait");
  const [net, setNet] = useState<Answer>("wait");
  useEffect(() => {
    const key = s && fromBase64(s.key, PQ_KEY_BYTES);
    const sig = s && fromBase64(s.sig, PQ_SIG_BYTES);
    if (!key || !sig) return;
    let on = true;
    setNet("wait");
    const t0 = performance.now();
    void verify(key, sig, text).then((ok) => on && setHere({ ok, ms: Math.max(1, Math.round(performance.now() - t0)) }));
    const timer = setTimeout(() => {
      const t1 = performance.now();
      verifyOnChain(key, sig, text).then(
        (ok) => on && setNet({ ok, ms: Math.round(performance.now() - t1) }),
        () => on && setNet("silent"),
      );
    }, 650);
    return () => {
      on = false;
      clearTimeout(timer);
    };
  }, [s, text]);
  return { here, net };
}

/** Swaps one letter for its neighbour, somewhere in the longest word: the smallest change a forger could make. */
function nudge(text: string): { text: string; at: number } {
  const words = [...text.matchAll(/[A-Za-z]{5,}/g)];
  const w = words[Math.floor(Math.random() * words.length)];
  const at = w ? w.index + Math.floor(Math.random() * w[0].length) : Math.floor(text.length / 2);
  const c = text.charCodeAt(at);
  return { text: text.slice(0, at) + String.fromCharCode(/[zZ]/.test(text[at]) ? c - 1 : c + 1) + text.slice(at + 1), at };
}

export function Workbench({ signed, title, onTone }: { signed: Signed | undefined; title: string; onTone: (fits: boolean, from: number) => void }) {
  const t = useT();
  const [text, setText] = useState(signed?.text ?? "");
  const area = useRef<HTMLTextAreaElement>(null);
  const from = useRef(0);
  useEffect(() => setText(signed?.text ?? ""), [signed]);
  const { here, net } = useAnswers(signed, text);
  const print = useMemo(() => (text ? textPrint(text) : null), [text]);
  const changed = !!signed && text !== signed.text;
  const fits = here === "wait" || here === "silent" || here.ok;
  const tell = useRef(onTone);
  tell.current = onTone;
  useEffect(() => {
    if (here !== "wait" && here !== "silent") tell.current(here.ok, from.current);
  }, [here]);
  const edit = (next: string) => {
    let i = 0;
    while (i < next.length && next[i] === text[i]) i++;
    from.current = i / Math.max(1, text.length);
    setText(next);
  };
  return (
    <section className="panel flex flex-col overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 pt-4 sm:px-5">
        <Eyebrow>{title}</Eyebrow>
        <span className="num shrink-0 text-[11px] text-subtle">{t("{n} characters", { n: text.length })}</span>
      </div>
      <p className="mt-2 px-4 text-[13px] leading-snug text-muted sm:px-5">{t("Change a letter, any letter. The signature was made for this text and no other.")}</p>
      <textarea
        ref={area}
        value={text}
        onChange={(e) => edit(e.target.value)}
        spellCheck={false}
        translate="no"
        aria-label={title}
        rows={Math.min(20, Math.max(8, text.split("\n").length + Math.floor(text.length / 90)))}
        className={cx(
          "mx-4 mt-3 field-sizing-content max-h-[520px] min-h-[200px] flex-1 resize-none rounded-[12px] border bg-bg/60 px-3.5 py-3 font-mono text-[11.5px] leading-[18px] break-all text-ink/90 transition-colors outline-none sm:mx-5",
          fits ? "border-line focus:border-accent/60" : "border-down/60 bg-down/[0.05]",
        )}
      />
      <SignatureStrip bytes={print} rows={6} bad={!fits} hunt className="mt-3 h-9 px-4 sm:px-5" />
      <div className="mt-3 grid gap-px border-t border-line bg-line sm:grid-cols-2">
        <Result label={t("Your browser")} a={here} />
        <Result label={t("X Layer's verifier")} a={net} />
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3 sm:px-5">
        <Button size="sm" variant={changed ? "outline" : "primary"} disabled={!signed} onClick={() => edit(nudge(text).text)}>
          {t("Change one letter")}
        </Button>
        <Button size="sm" variant={changed ? "primary" : "outline"} disabled={!changed} onClick={() => signed && edit(signed.text)}>
          {t("Put it back")}
        </Button>
        {signed && (
          <span className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted">
            <Copy text={signed.sig}>{t("Signature")}</Copy>
            <Copy text={signed.key}>
              {t("Key")} {shortAddr(fingerprintOf(fromBase64(signed.key, PQ_KEY_BYTES) ?? new Uint8Array()))}
            </Copy>
          </span>
        )}
      </div>
    </section>
  );
}

function Result({ label, a }: { label: string; a: Answer }) {
  const t = useT();
  const done = a !== "wait" && a !== "silent";
  return (
    <div className="flex items-center gap-3 bg-panel px-4 py-3 sm:px-5" aria-live="polite">
      <i className={cx("size-2.5 shrink-0 rounded-[3px] transition-colors", !done ? "blink bg-subtle" : a.ok ? "bg-accent shadow-[0_0_12px_var(--accent)]" : "bg-down shadow-[0_0_12px_var(--down)]")} />
      <span className="min-w-0 flex-1">
        <span className="block text-[11.5px] text-muted">{label}</span>
        <span className={cx("block text-[14px] font-semibold", !done ? "text-muted" : a.ok ? "text-accent" : "text-down")}>
          {a === "wait" ? t("Checking…") : a === "silent" ? t("No answer") : a.ok ? t("Fits") : t("Doesn't fit")}
        </span>
      </span>
      {done && <span className="num text-[11.5px] text-subtle">{t("{n} ms", { n: a.ms })}</span>}
    </div>
  );
}
