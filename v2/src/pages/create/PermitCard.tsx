import { useMemo } from "react";
import { keccak256 } from "viem";
import { SignatureStrip } from "@/components/quantum";
import { ShieldIcon } from "@/components/token";
import { cx, Eyebrow } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { permitText, utf8, type PermitFacts } from "@/lib/pq/statement";

// The text the launch will be signed over, written as the form is filled in, with its hash drawn as a strip under it:
// every letter typed changes the whole strip, which is the point of a signature.

/** 512 bytes that change completely with the text: its hash, stretched. */
export function textPrint(text: string): Uint8Array {
  const out = new Uint8Array(512);
  const src = utf8(text);
  const msg = new Uint8Array(src.length + 1);
  msg.set(src);
  for (let i = 0; i < 16; i++) {
    msg[src.length] = i;
    out.set(keccak256(msg, "bytes"), i * 32);
  }
  return out;
}

export function PermitCard({ facts, own }: { facts: PermitFacts; own: boolean }) {
  const t = useT();
  const wait = "…";
  const text = permitText(facts)
    .replace(/^(token|creator): $/gm, `$1: ${wait}`)
    .replace(/^(name|ticker|image): ""$/gm, `$1: ${wait}`)
    // the time is set when it is signed
    .replace(/^issued: .*$/m, `issued: ${wait}`);
  const print = useMemo(() => textPrint(text), [text]);
  return (
    <section className="panel overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 pt-4 sm:px-5">
        <Eyebrow>{t("Launch permit")}</Eyebrow>
        <span className="num flex items-center gap-1.5 text-[11px] text-accent">
          <ShieldIcon className="size-3.5" />
          ML-DSA-65
        </span>
      </div>
      <p className="mt-2 px-4 text-[12.5px] leading-snug text-muted sm:px-5">{own ? t("What XLaunch and your own quantum key sign, word for word.") : t("What XLaunch signs for this launch, word for word.")}</p>
      <pre translate="no" className="mx-4 mt-3 max-h-[196px] overflow-auto rounded-[10px] border border-line bg-bg/60 px-3 py-2.5 font-mono text-[10.5px] leading-[17px] break-all whitespace-pre-wrap sm:mx-5">
        {text.split("\n").map((l, i) => {
          const at = l.indexOf(": ");
          const k = at > 0 ? l.slice(0, at + 1) : "";
          return (
            <span key={i} className="block">
              {k ? <span className="text-subtle">{k} </span> : null}
              <span className={cx(i === 0 ? "text-accent" : k === "token:" ? "text-accent-2" : "text-ink/85")}>{k ? l.slice(at + 2) : l}</span>
            </span>
          );
        })}
      </pre>
      <SignatureStrip bytes={print} rows={6} className="mt-3 h-9 px-4 pb-3 sm:px-5" />
    </section>
  );
}
