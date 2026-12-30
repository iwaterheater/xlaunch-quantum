import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useLocation, useSearchParams } from "react-router";
import { SignatureField } from "@/components/SignatureField";
import { cleanSymbol, ShieldIcon } from "@/components/token";
import { Button, cx, TokenImage } from "@/components/ui";
import { VAULT_FACTORY } from "@/config/quantum";
import { useTokens } from "@/lib/api";
import { normalizeAddress } from "@/lib/chain/address";
import { fmtInt } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { CheckError, checkToken, type Check } from "@/lib/pq/check";
import { useQuantumInfo } from "@/lib/pq/keys";
import { fromBase64, PQ_SIG_BYTES } from "@/lib/pq/statement";
import { useTitle } from "@/lib/title";
import { CheckIntro, Checker } from "./quantum/Checker";
import { Limits, Technical } from "./quantum/Facts";
import { MyKey } from "./quantum/MyKey";
import { VaultSection } from "./quantum/Vault";
import { Workbench, type Signed } from "./quantum/Workbench";

// The post-quantum side in one place: check any token's launch signature from scratch in the browser, try to break one,
// keep a quantum key of your own, and the vault that key opens.

/** An address out of whatever was pasted: the address alone, or a link with one in it. */
const addressIn = (s: string) => normalizeAddress(/0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/.exec(s)?.[0]);

export default function Quantum() {
  const t = useT();
  useTitle(t("Quantum signatures"));
  const [params, setParams] = useSearchParams();
  const token = addressIn(params.get("token") ?? "");
  const { data: info } = useQuantumInfo();
  const [input, setInput] = useState(token ?? "");
  const [bad, setBad] = useState(false);
  const [check, setCheck] = useState<Check | null>(null);
  const [error, setError] = useState("");
  const [round, setRound] = useState(0);
  const running = !!check && !check.verdict && !error;

  useEffect(() => {
    setCheck(null);
    setError("");
    if (!token) return;
    setInput(token);
    let on = true;
    setCheck({ token, steps: {} });
    checkToken(token, (c) => on && setCheck(c)).catch((e) => {
      if (!on) return;
      const what = e instanceof CheckError ? e.what : "chain";
      setError(
        what === "file"
          ? t("The token's file can't be reached right now. This says nothing about the token.")
          : what === "keys"
            ? t("The list of our keys can't be reached right now. This says nothing about the token.")
            : t("X Layer can't be reached right now. This says nothing about the token."),
      );
    });
    return () => {
      on = false;
    };
    // `t` only words the error
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, round]);

  const open = useCallback((a: string) => setParams({ token: a }, { replace: false }), [setParams]);
  // what a check finds comes up below: bring it into view when it is out of sight
  useEffect(() => {
    if (!token) return;
    const timer = setTimeout(() => {
      const el = document.getElementById("check");
      const top = el?.getBoundingClientRect().top ?? 0;
      if (top > innerHeight - 200 || top < 0) el?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 120);
    return () => clearTimeout(timer);
  }, [token, round]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const a = addressIn(input);
    setBad(!a);
    if (!a) return;
    if (a === token) setRound((n) => n + 1);
    else open(a);
  };

  // what lies on the bench: the checked token's permit, or the sample
  const signed = useMemo<Signed | undefined>(() => {
    if (check?.block && check.text) return { text: check.text, key: check.block.platform.key, sig: check.block.platform.sig };
    return info && { text: info.sample.text, sig: info.sample.sig, key: info.keys[0].public_key };
  }, [check?.block, check?.text, info]);
  const ofToken = !!check?.block && !!check.text;
  const [fits, setFits] = useState({ ok: true, from: 0 });
  const onTone = useCallback((ok: boolean, from: number) => setFits({ ok, from }), []);
  const bytes = useMemo(() => (signed ? fromBase64(signed.sig, PQ_SIG_BYTES) : null), [signed]);
  // a token without a signature has nothing to draw
  const none = check && !ofToken;

  // links from the menu, a profile or a dialog land on a section; it may still be loading
  const { hash } = useLocation();
  useEffect(() => {
    if (!hash) return;
    const timer = setTimeout(() => document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
    return () => clearTimeout(timer);
  }, [hash]);

  return (
    <>
      {/* its own plain ground: the page's squares would mix with the field's bars */}
      <section className="relative isolate -mt-[66px] overflow-hidden border-b border-line bg-bg sm:-mt-[68px]">
        <div aria-hidden className="pointer-events-none absolute inset-y-0 left-0 -z-[5] hidden w-[60%] bg-gradient-to-r from-bg via-bg/80 via-45% to-transparent md:block" />
        <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 -z-[5] h-28 bg-gradient-to-t from-bg to-transparent" />
        <div className="mx-auto flex max-w-[1680px] flex-col justify-between gap-10 px-5 pt-[104px] pb-8 sm:px-10 md:min-h-[clamp(540px,74svh,700px)]">
          <div className="max-w-[620px]">
            <div className="rise inline-flex items-center gap-2 rounded-[8px] border border-line-2 bg-glass px-2.5 py-1.5 font-mono text-[10.5px] tracking-[0.18em] text-accent uppercase backdrop-blur-md">
              <i className="blink size-1.5 bg-accent" />
              <span className="whitespace-nowrap">ML-DSA-65</span> <span className="text-subtle">•</span> {t("checked by X Layer itself")}
            </div>
            <h1 className="display rise mt-5 text-[clamp(36px,4.3vw,70px)] leading-[1]">
              {t("Signed to outlast")} <span className="text-grad">{t("quantum computers.")}</span>
            </h1>
            <p className="rise mt-5 max-w-[520px] text-[15px] leading-relaxed text-muted [animation-delay:120ms]">
              {t("One day a quantum computer may forge the signatures wallets use now. XLaunch signs every launch with ML-DSA-65, a standard made to withstand that. Anyone can check any token, right here, without trusting us.")}
            </p>
            <form onSubmit={submit} noValidate className="rise mt-7 max-w-[560px] [animation-delay:200ms]">
              <div className={cx("flex items-center gap-2 rounded-full border bg-glass p-1.5 pl-5 backdrop-blur-md transition focus-within:border-accent", bad ? "border-down" : "border-line-2")}>
                <ShieldIcon className="size-5 shrink-0 text-accent" />
                <input
                  value={input}
                  onChange={(e) => {
                    setInput(e.target.value);
                    setBad(false);
                  }}
                  placeholder={t("Token address, 0x…")}
                  aria-label={t("Token address")}
                  aria-invalid={bad}
                  spellCheck={false}
                  autoComplete="off"
                  className="num h-10 min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-subtle"
                />
                <Button type="submit" disabled={running} className="h-10 px-5">
                  {running ? t("Checking…") : t("Check")}
                </Button>
              </div>
              {bad && (
                <p role="alert" className="mt-2 pl-5 text-[12.5px] text-down">
                  {t("Paste a token's address: 0x and 40 characters after it.")}
                </p>
              )}
            </form>
            <Recent current={token} onPick={open} />
          </div>
          {/* behind the words on a wide screen, a block of its own on a phone */}
          <SignatureField
            bytes={none ? null : bytes}
            tone={none ? "idle" : fits.ok ? "ok" : "bad"}
            scanning={running}
            from={fits.from}
            className="max-md:relative max-md:-mx-5 max-md:-my-6 max-md:h-[270px] max-md:[mask-image:linear-gradient(transparent,#000_16%,#000_84%,transparent)] md:absolute md:inset-0 md:-z-10"
          />
          <div className="flex flex-wrap items-end justify-between gap-4">
            <dl className="flex flex-wrap gap-x-9 gap-y-3">
              <Figure label={t("Signature")} value={t("{n} bytes", { n: fmtInt(3309) })} />
              <Figure label={t("Public key")} value={t("{n} bytes", { n: fmtInt(1952) })} />
              <Figure label={t("Signed launches")} value={info ? fmtInt(info.signed) : "—"} />
              <Figure label={t("Price of a check")} value={t("Free")} />
            </dl>
            <div className="hidden max-w-[330px] rounded-[10px] border border-line-2 bg-glass px-3 py-2 backdrop-blur-md md:block">
              <div className="flex items-center gap-2 text-[12.5px] font-semibold text-ink">
                <i className={cx("size-2 rounded-[2px]", none ? "bg-subtle" : fits.ok ? "bg-accent" : "bg-down")} />
                {running ? t("Looking for the signature…") : error ? t("The check didn't finish") : none ? t("No signature here") : fits.ok ? t("This is the signature itself") : t("It doesn't fit the text any more")}
              </div>
              <div className="mt-0.5 text-[12px] leading-snug text-muted">{none ? t("The field stays flat while there is nothing to draw.") : t("Every bar is one byte of it. Point at a bar to read it.")}</div>
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-[1680px] space-y-14 px-4 pt-6 sm:px-6 md:space-y-20">
        <div id="check" className="grid scroll-mt-[86px] gap-4 lg:grid-cols-2">
          {check ? <Checker check={check} error={error} onRetry={() => setRound((n) => n + 1)} /> : <CheckIntro signed={info?.signed} />}
          <Workbench signed={signed} title={ofToken ? t("The signed text") : t("A sample, signed by XLaunch")} onTone={onTone} />
        </div>
        <MyKey />
        {VAULT_FACTORY && <VaultSection />}
        <Limits />
        <Technical info={info} />
      </div>
    </>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="label text-[10px]">{label}</dt>
      <dd className="num mt-1 text-[15px] font-medium text-ink">{value}</dd>
    </div>
  );
}

/** The latest signed launches, one click from their check. */
function Recent({ current, onPick }: { current: string | null; onPick: (a: string) => void }) {
  const t = useT();
  const { data } = useTokens({ filter: "quantum", sort: "new", limit: 5 });
  if (!data?.length) return null;
  return (
    <div className="rise mt-4 flex flex-wrap items-center gap-2 [animation-delay:260ms]">
      <span className="label mr-1 text-[10px]">{t("Signed lately")}</span>
      {data.map((x) => (
        <button
          key={x.address}
          type="button"
          onClick={() => onPick(x.address)}
          className={cx("inline-flex h-8 items-center gap-2 rounded-full border bg-glass pr-3 pl-1 text-[12.5px] font-medium backdrop-blur-md transition", x.address === current ? "border-accent text-accent" : "border-line-2 text-ink hover:border-accent/60")}
        >
          <TokenImage src={x.image} address={x.address} size={24} rounded="rounded-full" />
          <span translate="no" className="max-w-[110px] truncate">
            {cleanSymbol(x.symbol)}
          </span>
        </button>
      ))}
    </div>
  );
}
