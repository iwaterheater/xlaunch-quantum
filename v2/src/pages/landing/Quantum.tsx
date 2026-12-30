import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { ShieldIcon } from "@/components/token";
import { Button, ButtonLink, cx, SectionHead } from "@/components/ui";
import { BRAND } from "@/config/brand";
import { VAULT_FACTORY } from "@/config/quantum";
import { fmtInt } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { useQuantumInfo } from "@/lib/pq/keys";
import { verify } from "@/lib/pq/mldsa";
import { fromBase64, PQ_KEY_BYTES, PQ_SIG_BYTES } from "@/lib/pq/statement";

// The post-quantum side on the home page: a real signature of ours in 3D, the text it was made for, and one button that
// changes a letter of it. The answer is worked out by the visitor's own browser, never drawn from a script.

const SignatureField = lazy(() => import("@/components/SignatureField").then((m) => ({ default: m.SignatureField })));

/** The text with one letter swapped for its neighbour. */
const swap = (text: string, at: number) => text.slice(0, at) + String.fromCharCode(text.charCodeAt(at) + (text[at] === "z" ? -1 : 1)) + text.slice(at + 1);

export function QuantumSection() {
  const t = useT();
  const { data: info } = useQuantumInfo();
  const box = useRef<HTMLDivElement>(null);
  // nothing here is loaded or drawn until the block comes near
  const [near, setNear] = useState(false);
  useEffect(() => {
    const io = new IntersectionObserver(([x]) => x.isIntersecting && setNear(true), { rootMargin: "500px" });
    io.observe(box.current!);
    return () => io.disconnect();
  }, []);

  const sample = info?.sample;
  const [at, setAt] = useState<number | null>(null);
  const text = !sample ? "" : at === null ? sample.text : swap(sample.text, at);
  const sig = useMemo(() => (sample ? fromBase64(sample.sig, PQ_SIG_BYTES) : null), [sample]);
  const [answer, setAnswer] = useState<{ ok: boolean; ms: number } | null>(null);
  useEffect(() => {
    const key = info && fromBase64(info.keys[0].public_key, PQ_KEY_BYTES);
    if (!near || !key || !sig || !text) return;
    let on = true;
    void verify(key, sig, text).then(async (ok) => {
      // timed on the second run: the first one also loads the library
      const from = performance.now();
      await verify(key, sig, text);
      if (on) setAnswer({ ok, ms: Math.max(1, Math.round(performance.now() - from)) });
    });
    return () => {
      on = false;
    };
  }, [near, info, sig, text]);

  const change = () => {
    const letters = [...(sample?.text ?? "").matchAll(/[a-z]/g)].map((m) => m.index);
    setAt(letters[Math.floor(Math.random() * letters.length)] ?? null);
  };
  const fits = answer?.ok ?? true;

  const facts = [
    [t("Signed at launch"), t("{brand} signs the token's own address, name, picture, links and terms before it goes on chain.", { brand: BRAND })],
    [t("Checked by the network"), t("X Layer has a verifier for these signatures built in, so nobody has to take our word for it.")],
    [t("A key of your own"), t("Link a quantum key to your wallet: a thief with your wallet can't launch in your name unnoticed.")],
    ...(VAULT_FACTORY ? [[t("A vault for tokens"), t("What you keep in it moves only with your quantum key. Your wallet alone can't touch it.")]] : []),
  ];

  return (
    <section className="mx-auto max-w-[1680px] px-4 pt-14 sm:px-6 md:pt-20">
      <SectionHead
        eyebrow={t("Post-quantum")}
        title={t("Every launch carries a post-quantum signature.")}
        sub={t("ML-DSA-65, a standard made to withstand quantum computers. Try to fool it: change a letter.")}
        right={
          <ButtonLink to="/quantum" variant="ghost" size="sm" arrow>
            {t("Check any token")}
          </ButtonLink>
        }
      />
      <div ref={box} className="panel frame relative isolate overflow-hidden">
        {/* the signature itself: behind the words on a wide screen, on top of them on a phone */}
        <div className="relative h-[230px] max-md:[mask-image:linear-gradient(#000_72%,transparent)] md:absolute md:inset-y-0 md:right-0 md:-z-10 md:h-auto md:w-[72%] md:[mask-image:linear-gradient(90deg,transparent_4%,#000_56%)]">
          {near && (
            <Suspense fallback={null}>
              <SignatureField bytes={sig} tone={!sig ? "idle" : fits ? "ok" : "bad"} from={at === null || !text ? 0 : at / text.length} className="absolute inset-0" />
            </Suspense>
          )}
        </div>

        <div className="flex max-w-[620px] flex-col gap-4 p-5 sm:p-7 md:min-h-[360px] md:justify-center">
          <div className="flex items-center gap-2 text-[13.5px] font-semibold">
            <ShieldIcon className={cx("size-5 transition-colors", fits ? "text-accent" : "text-down")} />
            <span className={fits ? "text-ink" : "text-down"}>{fits ? t("This signature fits this text") : t("One letter changed, and it doesn't fit any more")}</span>
          </div>
          <pre translate="no" className={cx("num rounded-[12px] border bg-bg/70 px-4 py-3 text-[12px] leading-[20px] break-all whitespace-pre-wrap text-ink/90 backdrop-blur-sm transition-colors", fits ? "border-line" : "border-down/60")}>
            {at === null ? (
              text || " \n \n \n "
            ) : (
              <>
                {text.slice(0, at)}
                <mark className="rounded-[3px] bg-down px-[1px] text-bg">{text[at]}</mark>
                {text.slice(at + 1)}
              </>
            )}
          </pre>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <Button size="sm" disabled={!sample} variant={at === null ? "primary" : "outline"} onClick={change}>
              {at === null ? t("Change one letter") : t("Change another")}
            </Button>
            {at !== null && (
              <Button size="sm" onClick={() => setAt(null)}>
                {t("Put it back")}
              </Button>
            )}
            <span className="text-[12.5px] text-muted" aria-live="polite">
              {answer ? t("Worked out by your browser in {n} ms", { n: fmtInt(answer.ms) }) : t("Your browser is working it out…")}
            </span>
          </div>
        </div>

        <dl className={cx("grid gap-px border-t border-line bg-line sm:grid-cols-2", facts.length === 4 ? "xl:grid-cols-4" : "lg:grid-cols-3")}>
          {facts.map(([k, v]) => (
            <div key={k} className="bg-panel p-5 last:odd:sm:col-span-2 lg:last:odd:col-span-1">
              <dt className="text-[14.5px] font-semibold">{k}</dt>
              <dd className="mt-1 text-[13px] leading-snug text-muted">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
