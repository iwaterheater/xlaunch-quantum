import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { encodeFunctionData, parseAbi, parseEventLogs, type Hex } from "viem";
import { BRAND } from "@/config/brand";
import { CONTRACTS, PERMITS, SUPPLY, ZERO } from "@/config/contracts";
import { explorerUrl, NETWORK } from "@/config/network";
import { NATIVE_QUOTE, type Quote } from "@/config/quotes";
import { unlockQuantum } from "@/components/quantum";
import { toast } from "@/components/toast";
import { ShieldIcon } from "@/components/token";
import { Button, cx, Eyebrow, PixelGlyph, QuoteIcon } from "@/components/ui";
import { requestConnect } from "@/components/wallet";
import { apiPost, useCoinUsd } from "@/lib/api";
import { factoryAbi, taxFactoryAbi } from "@/lib/chain/abis";
import { normalizeAddress } from "@/lib/chain/address";
import { chainTime } from "@/lib/chain/client";
import { classifyTxError, shortError, txErrorMessage } from "@/lib/chain/errors";
import type { LaunchKind } from "@/lib/chain/launch";
import { MIN_DIVIDEND_BALANCE, permitLaunchAbi, permitTaxLaunchAbi, SWAP_THRESHOLD } from "@/lib/chain/permit";
import { fromUnits, toUnits } from "@/lib/chain/units";
import { ensureAllowance, erc20Balance, sendTx, switchNetwork, useErc20Balance, useNativeBalance, useWallet, waitTx, type Tx } from "@/lib/chain/wallet";
import { fmtCoin, fmtNum, fmtOkb, fmtUsd, shortAddr } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { useWalletKeys } from "@/lib/pq/keys";
import { signedWith, useQuantumKey } from "@/lib/pq/keystore";
import { permitText, type PermitFacts } from "@/lib/pq/statement";
import { buyPresetsOf, isNative } from "@/lib/quote";
import { useTitle } from "@/lib/title";
import { firstBuy, storeImage, THIN, useLaunchpad, usePinning, useTickerTaken, type LaunchAbout, type LaunchPair, type Stored } from "./create/api";
import { FeeScene } from "./create/FeeScene";
import { areaCls, badCls, Block, Field, inputCls, PercentControl, Preset } from "./create/fields";
import { InfoTip } from "./create/InfoTip";
import { charLen, checkLinks, clip, decimalInput, DESC_MAX, IMAGE_TYPES, isImage, NAME_MAX, percentOf, SYMBOL_MAX, toBps, waitForIndexed } from "./create/lib";
import { PermitCard } from "./create/PermitCard";
import { Preview, Road, type PreviewProps } from "./create/Preview";
import { QuantumLaunchCard, useQuantumLaunch } from "./create/QuantumLaunch";
import { forgetAddress, mineAddress, type Mined } from "./create/vanity";

// The launch form: one page for both kinds of token. An instant pool goes straight into Uniswap V3 (1% per trade, shared
// with the creator); a dividend token starts on a curve, takes its own tax on every trade and pays it to the holders.
//
// What happens on "Launch": the image is stored (it went up while the form was filled in), a first buy paid in a token
// is approved, the launch permit is signed (by the launchpad always, by the creator's quantum key when they have one)
// and stored with the metadata, and the factory is called with the link to it. The token's address is known before all
// that: it is what the permit is signed for. The upgradeable factories (PERMITS) check a signature of ours themselves:
// the server hands it over with the link. In a Quantum Launch the creator's fees go to the vault of the creator's key, and
// the permit names it (create/QuantumLaunch.tsx).

type Form = { name: string; symbol: string; description: string; twitter: string; telegram: string; website: string; buy: string; feeTo: string };
const EMPTY: Form = { name: "", symbol: "", description: "", twitter: "", telegram: "", website: "", buy: "", feeTo: "" };

/** What a launch usually costs in gas, in OKB (measured on real launches). */
const GAS_OKB = 0.0002;

const wrapAbi = parseAbi(["function deposit() payable"]);
const launchedAbi = parseAbi([
  "event TokenLaunched(address indexed token, address indexed deployer, address indexed pool, address pairToken, uint256 dexId, uint256 launchConfigId, uint256 positionId, uint256 restrictionEndBlock, uint256 initialBuyAmount, uint256 initialBuyTokens)",
]);
const taxLaunchedAbi = parseAbi(["event TokenLaunched(address indexed token, address indexed creator, address curve, address pairToken, address distributor, uint256 configId, uint256 initialBuy, uint256 boughtTokens)"]);

export default function Create() {
  const t = useT();
  useTitle(t("Launch a token"));
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { address, isConnected, wrongNetwork } = useWallet();
  const [params] = useSearchParams();

  const [f, setF] = useState<Form>(EMPTY);
  // links from elsewhere may pick for the creator: /create?type=dividends&pair=NVDA
  const [kind, setKind] = useState<LaunchKind>(params.get("type") === "dividends" ? "tax" : "v3");
  const [pairAddr, setPairAddr] = useState("");
  const [morePairs, setMorePairs] = useState(false);
  const [elsewhere, setElsewhere] = useState(false);
  const [tax, setTax] = useState({ buy: "3", sell: "3", holders: "80", creator: "15" });
  const [ownSign, setOwnSign] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [imageError, setImageError] = useState("");
  const [status, setStatus] = useState<{ text: string; tone?: "error" | "calm"; hash?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [dragging, setDragging] = useState(false);

  const set = (k: keyof Form) => (e: { target: { value: string } }) => {
    const v = e.target.value;
    setF((s) => ({ ...s, [k]: k === "name" ? clip(v, NAME_MAX) : k === "symbol" ? clip(v, SYMBOL_MAX) : v }));
  };

  // ---------- terms and pairs ----------
  const lp = useLaunchpad();
  const pins = usePinning().data;
  const maxImage = pins?.maxBytes ?? 4 * 1024 * 1024;
  const wanted = params.get("pair")?.toUpperCase();
  const opens = (p: LaunchPair) => !lp.loaded || !!p[kind];
  const sel =
    lp.pairs.find((p) => p.quote.address === pairAddr && opens(p)) ??
    (!pairAddr && wanted ? lp.pairs.find((p) => (p.quote.ticker === wanted || p.quote.symbol.toUpperCase() === wanted) && opens(p)) : undefined) ??
    lp.pairs.find(opens) ??
    lp.pairs[0];
  const quote = sel.quote;
  const start = sel[kind];
  const native = isNative(quote);
  const terms = lp[kind];
  const coinUsd = useCoinUsd();
  const quoteUsd = native ? coinUsd : sel.usd;
  const thin = !native && sel.depth != null && sel.depth < THIN;
  // The first buy is typed in the pair's token: when the pair changes it starts over rather than mean the same number
  // of another token.
  const pairSeen = useRef(quote.address);
  useEffect(() => {
    if (pairSeen.current === quote.address) return;
    pairSeen.current = quote.address;
    setF((s) => (s.buy ? { ...s, buy: "" } : s));
  }, [quote.address]);

  // ---------- what was typed ----------
  const name = f.name.trim();
  const symbol = f.symbol.trim().replace(/^\$+/, "").toUpperCase();
  const taken = useTickerTaken(symbol);
  const { links, bad, ok: linksOk } = checkLinks(f);

  const buyPct = percentOf(tax.buy);
  const sellPct = percentOf(tax.sell);
  const holdersPct = percentOf(tax.holders);
  const creatorPct = percentOf(tax.creator);
  const burnPct = 100 - holdersPct - creatorPct;
  const badRate = kind === "tax" && !(buyPct >= 1 && buyPct <= 5 && sellPct >= 1 && sellPct <= 5);
  const badSplit = kind === "tax" && !(holdersPct >= 1 && creatorPct >= 0 && burnPct >= 0);
  const taxFacts = kind === "tax" && !badRate && !badSplit ? { buy: toBps(buyPct), sell: toBps(sellPct), dividend: toBps(holdersPct), creator: toBps(creatorPct), burn: 10_000 - toBps(holdersPct) - toBps(creatorPct) } : undefined;


  // the first buy, in the pair's token
  const buyRaw = f.buy && Number(f.buy) > 0 ? toUnits(f.buy, quote.decimals) : 0n;
  const buy = start && buyRaw > 0n ? firstBuy(start, fromUnits(buyRaw, quote.decimals), taxFacts?.buy ?? 0) : undefined;
  const share = buy ? (buy.tokens / SUPPLY) * 100 : 0;

  // ---------- the wallet ----------
  const { data: okb } = useNativeBalance(address);
  const erc = useErc20Balance(native && kind === "v3" ? undefined : quote.address, address, 15_000).data;
  /** What the wallet can put into a first buy on this pair. A dividend token takes wrapped OKB; plain OKB is wrapped on
   *  the way, so both count. */
  const balance = native ? (okb === undefined ? undefined : okb + (kind === "tax" ? (erc ?? 0n) : 0n)) : erc;
  const wraps = native && kind === "tax" && buyRaw > 0n && erc !== undefined && erc < buyRaw;
  const short = balance !== undefined && balance < buyRaw + (native ? terms.fee : 0n);
  const feeShort = !native && okb !== undefined && okb < terms.fee;
  /** Requests the wallet will show, the launch itself included. */
  const asks = 1 + (buyRaw > 0n && !(native && kind === "v3") ? 1 : 0) + (wraps ? 1 : 0);

  // ---------- the address the token will have ----------
  const [mined, setMined] = useState<Mined | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    setMined(null);
    if (!address) return;
    let on = true;
    mineAddress(kind, address).then((m) => on && setMined(m), () => {});
    return () => {
      on = false;
    };
  }, [kind, address, round]);

  // ---------- quantum ----------
  const { key: ownKey } = useQuantumKey(address);
  const walletKey = useWalletKeys(address).data?.key;
  /** A Quantum Launch is on: its vault, proven to open with the key. */
  const quantum = useQuantumLaunch(address, kind);
  const vault = quantum.vault?.address;
  const signOwn = !!ownKey && (ownSign || !!vault);

  // ---------- where the creator's share goes ----------
  const other = elsewhere && kind === "v3" && !vault;
  const feeTo = vault ?? (other ? normalizeAddress(f.feeTo.trim()) : undefined);
  const badFeeTo = other && !!f.feeTo.trim() && !feeTo;

  // ---------- image ----------
  const previewRef = useRef("");
  previewRef.current = preview;
  useEffect(() => () => void (previewRef.current && URL.revokeObjectURL(previewRef.current)), []);
  const uploadRef = useRef<{ file: File; uri: Promise<string> } | null>(null);
  const [imageUri, setImageUri] = useState("");
  const upload = (img: File) => {
    if (uploadRef.current?.file !== img) {
      const uri = storeImage(img);
      uploadRef.current = { file: img, uri };
      uri.then(
        (u) => uploadRef.current?.uri === uri && setImageUri(u),
        () => uploadRef.current?.uri === uri && (uploadRef.current = null),
      );
    }
    return uploadRef.current.uri;
  };
  async function pickImage(next?: File | null) {
    if (!next) return;
    const mb = (n: number) => (n >= 1024 * 1024 ? `${+(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);
    if (next.size > maxImage) return setImageError(t("That image is {n}. It has to be under {max}.", { n: mb(next.size), max: mb(maxImage) }));
    if (!(await isImage(next))) return setImageError(t("Choose a PNG, JPG, GIF or WebP image"));
    setImageError("");
    setStatus(null);
    setFile(next);
    setImageUri("");
    setPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(next);
    });
  }
  const named = !!file && !!name && !!symbol;
  // the image goes up as soon as the token has a name, so the launch itself is quick
  useEffect(() => {
    if (named && file) upload(file).catch(() => {});
  }, [named, file]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- the permit ----------
  const about = {
    name,
    symbol,
    description: f.description.trim(),
    ...links,
  };
  const facts: PermitFacts = {
    token: mined?.token ?? "",
    creator: address ?? "",
    kind,
    pair: quote.address,
    ...about,
    image: imageUri,
    tax: taxFacts,
    creatorKey: signOwn ? ownKey.fingerprint : undefined,
    vault,
    issued: 0,
  };

  const missing = [!file && t("an image"), !name && t("a name"), !symbol && t("a ticker"), other && !feeTo && t("the fee wallet")].filter(Boolean) as string[];
  const ready = !missing.length && linksOk && !badRate && !badSplit && !badFeeTo && !!start && terms.open && !short && !feeShort;

  // ---------- launch ----------
  /** The last metadata stored and what it was stored for: a second try after a cancelled signature reuses it. */
  const storedRef = useRef<{ key: string; at: number; out: Stored } | null>(null);
  // whoever has gone to another page meanwhile isn't pulled away from it
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  async function store(m: Mined, image: string): Promise<Stored> {
    const body: LaunchAbout = { kind, creator: m.creator.toLowerCase(), salt: m.salt, pair: quote.address, ...about, image, tax: taxFacts, issued: 0, ...(PERMITS && start ? { config: Number(start.configId), feeTo: feeTo ?? "" } : {}), ...(vault ? { vault } : {}) };
    const key = JSON.stringify([body, signOwn && ownKey?.fingerprint]);
    const last = storedRef.current;
    if (last?.key === key && Date.now() - last.at < 10 * 60_000) return last.out;
    body.issued = await chainTime();
    let quantum;
    if (signOwn && ownKey) {
      setStatus({ text: t("Signing with your quantum key…") });
      if (!(await unlockQuantum(m.creator))) throw Object.assign(new Error("cancelled"), { name: "KeyLocked" });
      quantum = await signedWith(m.creator, permitText({ ...facts, token: m.token, creator: m.creator, image, issued: body.issued }));
    }
    setStatus({ text: t("Signing the launch permit…") });
    const out = await apiPost<Stored>("/api/ipfs", { ...body, ...(quantum ? { quantum } : {}) });
    storedRef.current = { key, at: Date.now(), out };
    return out;
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy || quantum.busy) return;
    if (!address) return requestConnect();
    if (wrongNetwork) {
      setSwitching(true);
      await switchNetwork().catch(() => {});
      return setSwitching(false);
    }
    if (!ready || !file || !lp.loaded || !start) return;
    setBusy(true);
    const tid = `launch-${Date.now()}`;
    const sym = "$" + symbol;
    let hash: Hex | undefined;
    try {
      setStatus({ text: t("Uploading the image…") });
      const image = await upload(file);
      setStatus({ text: t("Reserving the token's address…") });
      const m = await mineAddress(kind, address);

      let approved = false;
      if (buyRaw > 0n && !(native && kind === "v3")) {
        if (native) {
          const lacks = buyRaw - (await erc20Balance(CONTRACTS.wokb, address));
          if (lacks > 0n) {
            setStatus({ text: t("Wrapping {a} for the first buy: confirm in your wallet…", { a: fmtOkb(fromUnits(lacks)) }) });
            await waitTx(await sendTx({ to: CONTRACTS.wokb, value: lacks, data: encodeFunctionData({ abi: wrapAbi, functionName: "deposit" }) }));
          }
        }
        approved = await ensureAllowance(
          { token: quote.address, spender: kind === "v3" ? CONTRACTS.factory : CONTRACTS.taxFactory, owner: address, amount: buyRaw },
          () => setStatus({ text: t("Allow the launch contract to take {a} for the first buy: confirm in your wallet…", { a: fmtCoin(fromUnits(buyRaw, quote.decimals), quote.symbol) }) }),
          (h) => setStatus({ text: t("Waiting for the approval…"), hash: h }),
        );
      }

      const { metadataURI, token, permit } = await store(m, image);
      // a server of another version than this page would sign for other contracts
      if (token !== m.token || !permit === PERMITS) throw new Error(t("The server signed this launch for another address. Reload the page and try again."));
      const leave = permit && { ...permit, deadline: BigInt(permit.deadline) };

      // the first buy lands inside the launch, so nothing trades ahead of it; the floor only guards against rounding
      const minOut = buy ? (toUnits(buy.tokens.toFixed(6)) * 98n) / 100n : 0n;
      let tx: Tx;
      if (start.kind === "v3") {
        const args = [{ name, symbol, metadataURI, rewardRecipient: (feeTo ?? ZERO) as Hex }, start.configId, 0n, m.salt, minOut, native ? 0n : buyRaw] as const;
        tx = {
          to: CONTRACTS.factory,
          value: terms.fee + (native ? buyRaw : 0n),
          data: leave ? encodeFunctionData({ abi: permitLaunchAbi, functionName: "launchToken", args: [...args, leave] }) : encodeFunctionData({ abi: factoryAbi, functionName: "launchToken", args }),
        };
      } else {
        const p = {
          name,
          symbol,
          metadataURI,
          buyTaxBps: taxFacts!.buy,
          sellTaxBps: taxFacts!.sell,
          dividendBps: taxFacts!.dividend,
          creatorBps: taxFacts!.creator,
          burnBps: taxFacts!.burn,
          minDividendBalance: MIN_DIVIDEND_BALANCE,
          swapThreshold: SWAP_THRESHOLD,
        };
        const args = [p, start.configId, m.salt, buyRaw, minOut] as const;
        tx = {
          to: CONTRACTS.taxFactory,
          value: terms.fee,
          data: leave ? encodeFunctionData({ abi: permitTaxLaunchAbi, functionName: "launchToken", args: [...args, leave] }) : encodeFunctionData({ abi: taxFactoryAbi, functionName: "launchToken", args }),
        };
      }
      setStatus({ text: t("Confirm the launch in your wallet…") });
      hash = await sendTx(tx, { patient: approved || wraps });
      setStatus({ text: t("Launching on {network}…", { network: NETWORK.name }), hash });
      toast({ id: tid, tone: "pending", title: t("Launching {sym}", { sym }), body: t("Waiting for the block…"), href: explorerUrl.tx(hash), hrefLabel: t("View on explorer ↗") });

      const receipt = await waitTx(hash);
      const made = (start.kind === "v3" ? parseEventLogs({ abi: launchedAbi, logs: receipt.logs }) : parseEventLogs({ abi: taxLaunchedAbi, logs: receipt.logs }))[0]?.args.token.toLowerCase() ?? m.token;
      forgetAddress(m);
      storedRef.current = null;
      setStatus({ text: t("Launched! Opening its page…"), hash });
      toast({ id: tid, tone: "ok", title: t("{sym} is live", { sym }), body: t("Your token is already trading."), href: explorerUrl.tx(hash), hrefLabel: t("View on explorer ↗") });
      const data = await waitForIndexed(made);
      if (data) qc.setQueryData(["token", made], data);
      if (here.current) navigate(`/token/${made}`);
    } catch (err) {
      const locked = (err as Error).name === "KeyLocked";
      const what = classifyTxError(err);
      const text = locked ? t("Your quantum key stayed locked. Open it, or launch without its signature.") : launchError(t, err, what);
      const quiet = what === "cancelled" || locked;
      setStatus({ tone: quiet ? "calm" : "error", text, hash });
      toast({ id: tid, tone: quiet ? "info" : "error", title: quiet ? t("Launch cancelled") : t("Launch failed"), body: text, ...(hash ? { href: explorerUrl.tx(hash), hrefLabel: t("View on explorer ↗") } : {}) });
      setBusy(false);
      // a permit the contract refused is not worth sending again
      if (what === "permit") storedRef.current = null;
      // an address that turned out to be used makes room for a new one
      if (what === "reverted") {
        forgetAddress({ kind, creator: address });
        setRound((n) => n + 1);
      }
    }
  }

  const launching = busy && !status?.tone;
  const label = !isConnected
    ? t("Connect wallet")
    : wrongNetwork
      ? t("Switch to {chain}", { chain: NETWORK.name })
      : busy
        ? t("Launching…")
        : signOwn
          ? t("Sign and launch")
          : t("Launch token");
  const deep = lp.pairs.filter((p) => p.depth === null || p.depth === undefined || p.depth >= THIN);
  const shallow = lp.pairs.filter((p) => p.depth != null && p.depth < THIN);
  const feeName = terms.fee > 0n ? fmtOkb(fromUnits(terms.fee)) : t("free");
  const shown: PreviewProps = {
    kind,
    image: preview,
    name,
    symbol,
    description: about.description,
    launching,
    buy,
    start,
    quote,
    quoteUsd,
    address: mined?.token,
    connected: !!address,
    tax: taxFacts,
    creatorShareBps: lp.v3.creatorShareBps,
  };
  let n = 0;
  const no = () => String(++n).padStart(2, "0");

  return (
    <div className="mx-auto max-w-[1240px] pb-16">
      <header className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div className="keepout max-w-[680px]">
          <Eyebrow>
            {t("Launch")} · {NETWORK.name}
          </Eyebrow>
          <h1 className="display rise mt-3.5 text-[clamp(32px,4vw,54px)]">{t("Launch a token")}</h1>
          <p className="mt-2.5 text-[15px] text-muted">{t("Liquidity locked at launch, a quantum signature on every launch. No presale, no team tokens.")}</p>
        </div>
        <dl className="keepout hidden items-end gap-7 sm:flex">
          <div>
            <dt className="label text-[10px]">{t("Launch fee")}</dt>
            <dd className="num mt-1 text-[17px]">{feeName}</dd>
          </div>
          <div>
            <dt className="label text-[10px]">{t("Gas, about")}</dt>
            <dd className="num mt-1 text-[17px]">{coinUsd > 0 ? fmtUsd(GAS_OKB * coinUsd) : fmtOkb(GAS_OKB)}</dd>
          </div>
        </dl>
      </header>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
        <form onSubmit={onSubmit} className="panel frame min-w-0 p-4 sm:p-7" noValidate>
          <fieldset disabled={busy} className="m-0 min-w-0 space-y-5 border-0 p-0">
            <Block n={no()} title={t("Token")} aside={t("name, image and links")} first>
              <div className="space-y-5">
                <div className="flex flex-col gap-5 min-[480px]:flex-row">
                  <label
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragging(true);
                    }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragging(false);
                      void pickImage(e.dataTransfer.files?.[0]);
                    }}
                    className={cx(
                      "group relative mx-auto flex aspect-square w-[148px] shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-[14px] border border-dashed transition min-[480px]:mx-0 min-[480px]:w-[140px]",
                      dragging ? "border-accent bg-accent-soft" : imageError ? "border-down" : "border-line-2 bg-panel-2 hover:border-accent",
                      !preview && "bg-lattice",
                    )}
                  >
                    {preview ? (
                      <>
                        <img src={preview} alt="" className="size-full object-cover" />
                        <span className="label absolute inset-x-0 bottom-0 bg-glass py-1 text-center text-[9.5px] text-ink opacity-0 backdrop-blur transition group-hover:opacity-100">{t("Change")}</span>
                      </>
                    ) : (
                      <span className="flex flex-col items-center gap-1.5 px-2 text-center">
                        <PixelGlyph seed={symbol || 5} size={34} className="opacity-80" />
                        <span className="label text-[10px] text-ink group-hover:text-accent">{t("Add image")}</span>
                        <span className="text-[10.5px] text-subtle">{t("Up to {n}", { n: maxImage >= 1024 * 1024 ? `${Math.round(maxImage / 1024 / 1024)} MB` : `${Math.round(maxImage / 1024)} KB` })}</span>
                      </span>
                    )}
                    <input
                      type="file"
                      accept={IMAGE_TYPES}
                      className="sr-only"
                      aria-label={t("Token image")}
                      onChange={(e) => {
                        void pickImage(e.target.files?.[0]);
                        e.target.value = "";
                      }}
                    />
                  </label>

                  <div className="min-w-0 flex-1 space-y-4">
                    <Field label={t("Name")} hint={`${charLen(f.name)}/${NAME_MAX}`} htmlFor="c-name">
                      <input id="c-name" className={inputCls} value={f.name} onChange={set("name")} placeholder={t("Lunar Cat")} autoComplete="off" />
                    </Field>
                    <Field label={t("Ticker")} hint={`${charLen(f.symbol)}/${SYMBOL_MAX}`} htmlFor="c-symbol">
                      <input id="c-symbol" className={cx(inputCls, "num uppercase")} value={f.symbol} onChange={set("symbol")} placeholder="LCAT" autoComplete="off" spellCheck={false} />
                      {taken > 0 && (
                        <p className="mt-1.5 text-[12.5px] text-warn">
                          {taken === 1
                            ? t("1 token already uses this ticker. You can still launch: a token is told apart by its address.")
                            : t("{n} tokens already use this ticker. You can still launch: a token is told apart by its address.", { n: taken >= 30 ? "30+" : taken })}
                        </p>
                      )}
                    </Field>
                  </div>
                </div>

                {imageError && (
                  <p role="alert" className="rounded-[10px] border border-down/40 bg-down/10 px-3.5 py-2.5 text-[13px] text-down">
                    {imageError}
                  </p>
                )}

                <Field label={t("Description")} hint={`${t("optional")} · ${f.description.length}/${DESC_MAX}`} htmlFor="c-desc">
                  <textarea id="c-desc" className={cx(areaCls, "h-24 resize-none py-2.5 leading-relaxed")} value={f.description} onChange={set("description")} maxLength={DESC_MAX} placeholder={t("What is this token about?")} />
                </Field>

                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="X" htmlFor="c-x" error={bad.twitter && t("Use an X handle or an x.com link")}>
                    <input id="c-x" className={cx(inputCls, bad.twitter && badCls)} value={f.twitter} onChange={set("twitter")} placeholder={t("@handle")} spellCheck={false} />
                  </Field>
                  <Field label={t("Telegram")} htmlFor="c-tg" error={bad.telegram && t("Use a Telegram name or a t.me link")}>
                    <input id="c-tg" className={cx(inputCls, bad.telegram && badCls)} value={f.telegram} onChange={set("telegram")} placeholder="t.me/…" spellCheck={false} />
                  </Field>
                  <Field label={t("Website")} htmlFor="c-web" error={bad.website && t("Enter a full web address, like https://example.com")}>
                    <input id="c-web" className={cx(inputCls, bad.website && badCls)} value={f.website} onChange={set("website")} placeholder="https://" spellCheck={false} />
                  </Field>
                </div>
              </div>
            </Block>

            <Block n={no()} title={t("Type")} aside={t("fixed at launch")}>
              <div role="radiogroup" aria-label={t("Type")} className="grid gap-2.5 sm:grid-cols-2">
                {(
                  [
                    ["v3", t("Instant pool"), t("Trades on Uniswap V3 from the first block. 1% per trade, and most of it is yours."), t("The whole supply goes into a Uniswap V3 pool in the launch transaction and the liquidity is locked. Every trade pays the pool's 1% fee; you claim your share whenever you like.")],
                    ["tax", t("Dividends"), t("A 1–5% tax on every trade, paid out to the holders in {sym}.", { sym: quote.symbol }), t("Starts on a curve and moves to a Uniswap V2 pair once the curve is sold out. You set the tax and how it is split between the holders, you and burning.")],
                  ] as const
                ).map(([v, title, sub, more]) => {
                  const on = kind === v;
                  return (
                    <label
                      key={v}
                      className={cx(
                        "group relative isolate flex min-h-[112px] cursor-pointer items-start gap-2.5 rounded-[14px] border px-3.5 py-3 transition",
                        on ? (v === "tax" ? "border-gold/55 bg-gold-soft" : "border-accent/60 bg-accent-soft") : "border-line hover:border-line-2",
                      )}
                    >
                      <FeeScene kind={v} active={on} />
                      <input type="radio" name="kind" className={cx("mt-1", v === "tax" ? "accent-gold" : "accent-accent")} checked={on} onChange={() => setKind(v)} />
                      <span className="min-w-0 max-w-[62%]">
                        <span className="flex items-center gap-1.5 text-[14px] font-semibold">
                          <span className="truncate">{title}</span>
                          <InfoTip text={more} label={title} />
                        </span>
                        <span className="mt-1 block text-[12px] leading-snug text-muted">{sub}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </Block>

            <Block n={no()} title={t("Pair")} aside={t("what your token trades against")}>
              <div role="radiogroup" aria-label={t("Pair")} className="flex flex-wrap gap-2">
                {deep.map((p) => (
                  <PairChip key={p.quote.address} quote={p.quote} on={p === sel} off={!opens(p)} onClick={() => setPairAddr(p.quote.address)} />
                ))}
                {(morePairs || (shallow.includes(sel) && !!pairAddr)) &&
                  shallow.map((p) => <PairChip key={p.quote.address} quote={p.quote} on={p === sel} off={!opens(p)} thin onClick={() => setPairAddr(p.quote.address)} />)}
                {shallow.length > 0 && !morePairs && (
                  <button type="button" onClick={() => setMorePairs(true)} className="h-10 rounded-full border border-dashed border-line-2 px-4 text-[13px] text-muted transition hover:text-ink">
                    + {t("{n} with a thin market", { n: shallow.length })}
                  </button>
                )}
              </div>
              <p className="mt-2.5 text-[13px] leading-relaxed text-muted">
                {native
                  ? t("Priced in OKB, the network's own token: every wallet on X Layer has it.")
                  : quote.kind === "stable"
                    ? t("Priced in USDC, so its price reads in dollars. People can still pay with OKB: it is exchanged on the way.")
                    : t("Priced in {sym}, tokenized {name} stock, so your token moves with it. People can still pay with OKB: it is exchanged on the way.", { sym: quote.symbol, name: quote.name })}
              </p>
              {thin && (
                <p className="mt-2 text-[12.5px] leading-relaxed text-warn">
                  {sel.depth! > 0
                    ? t("Only {usd} stands behind {sym} on X Layer right now: people paying with OKB would lose most of it on the way. Pick a deeper pair unless your holders already have {sym}.", { usd: fmtUsd(sel.depth!), sym: quote.symbol })
                    : t("There is no market for {sym} on X Layer yet, so only people who already have it could buy your token.", { sym: quote.symbol })}
                </p>
              )}
            </Block>

            {kind === "v3" ? (
              <Block n={no()} title={t("Trading fee")} aside={t("1% per trade, fixed")}>
                <Split
                  parts={[
                    { share: lp.v3.creatorShareBps / 100, cls: "bg-accent", label: t("You") },
                    { share: 100 - lp.v3.creatorShareBps / 100, cls: "bg-line-2", label: BRAND },
                  ]}
                />
                <p className="mt-3 text-[13px] leading-relaxed text-muted">
                  {t("Buys pay the fee in {sym} and {c}% of it is yours, for as long as the token trades. Sells pay it in your token, and {c}% of that is burned.", { sym: quote.symbol, c: fmtNum(lp.v3.creatorShareBps / 100) })}
                </p>
                {vault ? (
                  <p className="mt-3.5 flex items-center gap-2 text-[13px] text-ink">
                    <ShieldIcon className="size-4 shrink-0 text-accent" />
                    <span>
                      {t("Your share goes to your quantum vault")} <span className="num text-[12px]">{shortAddr(vault, 8, 6)}</span>
                    </span>
                  </p>
                ) : (
                  <div className="mt-3.5">
                    <label className="inline-flex cursor-pointer items-center gap-2.5 text-[13px]">
                      <input type="checkbox" className="size-4 accent-accent" checked={elsewhere} onChange={(e) => setElsewhere(e.target.checked)} />
                      {t("Send my share to another wallet")}
                    </label>
                    {elsewhere && (
                      <div className="rise mt-2.5">
                        <Field label={t("Fee wallet")} htmlFor="c-fee" error={badFeeTo && t("That is not an address on X Layer")}>
                          <input id="c-fee" className={cx(inputCls, "num text-[13px]", badFeeTo && badCls)} value={f.feeTo} onChange={set("feeTo")} placeholder="0x…" spellCheck={false} autoComplete="off" />
                        </Field>
                      </div>
                    )}
                  </div>
                )}
              </Block>
            ) : (
              <Block n={no()} title={t("Tax and dividends")} aside={t("fixed at launch")}>
                <div className="grid gap-5 sm:grid-cols-2">
                  <Field label={t("On every buy")} htmlFor="c-tbuy">
                    <PercentControl id="c-tbuy" label={t("On every buy")} value={tax.buy} onChange={(v) => setTax((s) => ({ ...s, buy: decimalInput(v, 2) ?? s.buy }))} min={1} max={5} step={0.5} presets={[1, 2, 3, 5]} bad={!(buyPct >= 1 && buyPct <= 5)} />
                  </Field>
                  <Field label={t("On every sell")} htmlFor="c-tsell">
                    <PercentControl id="c-tsell" label={t("On every sell")} value={tax.sell} onChange={(v) => setTax((s) => ({ ...s, sell: decimalInput(v, 2) ?? s.sell }))} min={1} max={5} step={0.5} presets={[1, 2, 3, 5]} bad={!(sellPct >= 1 && sellPct <= 5)} />
                  </Field>
                </div>
                {badRate && <p className="mt-2 text-[12.5px] text-down">{t("Each rate has to be between 1% and 5%.")}</p>}
                <div className="mt-5">
                  <div className="label mb-2 text-[10px]">{t("Where it goes")}</div>
                  <Split
                    parts={[
                      { share: holdersPct || 0, cls: "bg-gold", label: t("Holders") },
                      { share: creatorPct || 0, cls: "bg-accent", label: t("You") },
                      { share: Math.max(0, burnPct || 0), cls: "bg-down/80", label: t("Burn") },
                    ]}
                  />
                  <div className="mt-3.5 grid gap-5 sm:grid-cols-2">
                    <Field label={t("Holders")} htmlFor="c-sh">
                      <PercentControl id="c-sh" label={t("Holders")} value={tax.holders} onChange={(v) => setTax((s) => fitSplit({ ...s, holders: decimalInput(v, 2) ?? s.holders }, "creator"))} min={1} max={100} step={1} presets={[50, 80, 100]} bad={badSplit} />
                    </Field>
                    <Field label={t("You")} htmlFor="c-sc">
                      <PercentControl id="c-sc" label={t("You")} value={tax.creator} onChange={(v) => setTax((s) => fitSplit({ ...s, creator: decimalInput(v, 2) ?? s.creator }, "holders"))} min={0} max={99} step={1} presets={[0, 10, 15, 30]} bad={badSplit} />
                    </Field>
                  </div>
                  <p className="mt-3.5 text-[13px] leading-relaxed text-muted">
                    {t("The platform takes {p}% of the tax first; these shares split the rest, and what is left over burns your token. Holders are paid in {sym} for as long as they hold at least 1,000 tokens.", {
                      p: fmtNum(lp.tax.protocolFeeBps / 100),
                      sym: native ? "WOKB" : quote.symbol,
                    })}
                  </p>
                </div>
              </Block>
            )}

            <Block n={no()} title={t("First buy")} aside={t("optional · same transaction")}>
              <div className="relative">
                <input
                  id="c-buy"
                  className={cx(inputCls, "num h-12 pr-24 text-[16px]", short && badCls)}
                  inputMode="decimal"
                  value={f.buy}
                  onChange={(e) => {
                    const v = decimalInput(e.target.value, quote.decimals);
                    if (v !== null) setF((s) => ({ ...s, buy: v }));
                  }}
                  placeholder="0.0"
                  aria-label={t("First buy")}
                />
                <span translate="no" className="pointer-events-none absolute top-1/2 right-3 flex -translate-y-1/2 items-center gap-1.5 text-[13px] font-medium text-ink">
                  <QuoteIcon quote={quote} className="size-5" />
                  {quote.symbol}
                </span>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                {buyPresetsOf(quote, quoteUsd).map((v) => (
                  <Preset key={v} active={f.buy === v} onClick={() => setF((s) => ({ ...s, buy: s.buy === v ? "" : v }))}>
                    {v}
                  </Preset>
                ))}
                {buy && (
                  <span className="ml-1 text-[12.5px] text-muted">
                    ≈ {t("{n} tokens, {p}% of the supply", { n: fmtNum(buy.tokens), p: share < 0.01 ? "<0.01" : share.toFixed(2) })}
                    {quoteUsd > 0 && <> · {fmtUsd(fromUnits(buyRaw, quote.decimals) * quoteUsd)}</>}
                  </span>
                )}
              </div>
              {balance !== undefined && (buyRaw > 0n || !native) && (
                <p className={cx("mt-2 text-[12px]", short ? "text-warn" : "text-subtle")}>
                  {short
                    ? t("Your wallet holds {bal}: not enough for this.", { bal: fmtCoin(fromUnits(balance, quote.decimals), quote.symbol) })
                    : t("Wallet balance: {bal}", { bal: fmtCoin(fromUnits(balance, quote.decimals), quote.symbol) })}
                </p>
              )}
              {!native && erc === 0n && (
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">{t("No {sym} in your wallet? Launch without a first buy and buy with OKB on the token's page right after.", { sym: quote.symbol })}</p>
              )}
              {buy?.clears && <p className="mt-2 text-[12.5px] text-warn">{t("This buys out the whole curve: the token graduates in its first transaction, and what is left of your {sym} comes back.", { sym: quote.symbol })}</p>}
              {!buy?.clears && share > 20 && <p className="mt-2 text-[12.5px] text-warn">{t("You would hold {p}% of the supply. Traders look at that first.", { p: share.toFixed(0) })}</p>}
            </Block>

            <Block n={no()} title={t("Snipe protection")} aside={start?.kind === "v3" ? t("first {n} blocks, about {m} min", { n: start.restrictionBlocks, m: Math.max(1, Math.round(start.restrictionBlocks / 60)) }) : undefined}>
              <p className="text-[13px] leading-relaxed text-muted">
                {kind === "v3"
                  ? t("Right after launch no wallet can hold more than {p}% of the supply, so bots can't sweep the pool. Your first buy lands inside the launch itself, before the limit starts and before anyone else.", { p: start?.kind === "v3" ? fmtNum(start.maxWalletBps / 100) : "2" })
                  : t("Your first buy lands inside the launch itself, before anyone else. After that the tax on every buy and sell works against bots: a quick round trip costs them {p}% and more, and the holders get it.", { p: fmtNum((buyPct || 0) + (sellPct || 0)) })}
              </p>
            </Block>

            <Block n={no()} title={t("Quantum signature")} aside="ML-DSA-65">
              <div className="space-y-2.5">
                <div className="flex items-start gap-3 rounded-[14px] border border-accent/30 bg-accent-soft px-3.5 py-3">
                  <ShieldIcon className="mt-0.5 size-5 shrink-0 text-accent" />
                  <p className="text-[13px] leading-relaxed text-muted">
                    <b className="font-semibold text-ink">{t("XLaunch signs every launch.")}</b>{" "}
                    {t("The signature covers this token's exact address, name, image, links and terms, and holds even against a quantum computer. Anyone can check it, a copy of your token fails. It is free and needs no extra confirmation.")}
                  </p>
                </div>
                {quantum.offered && <QuantumLaunchCard q={quantum} />}
                {vault ? null : ownKey ? (
                  <label className={cx("flex cursor-pointer items-start gap-3 rounded-[14px] border px-3.5 py-3 transition", ownSign ? "border-accent/50" : "border-line hover:border-line-2")}>
                    <input type="checkbox" className="mt-0.5 size-4 accent-accent" checked={ownSign} onChange={(e) => setOwnSign(e.target.checked)} />
                    <span className="min-w-0 text-[13px] leading-relaxed text-muted">
                      <b className="font-semibold text-ink">{t("Sign with my quantum key too")}</b> <span className="num text-[12px]">{shortAddr(ownKey.fingerprint)}</span>
                      <br />
                      {t("Proves that the launch is yours, even if someone breaks your wallet's key one day.")}
                      {!ownSign && walletKey?.fingerprint === ownKey.fingerprint && <span className="mt-1 block text-warn">{t("Your wallet has named this key, so the token's page will say that its signature is missing.")}</span>}
                    </span>
                  </label>
                ) : quantum.offered ? null : (
                  <p className="text-[13px] text-muted">
                    {t("You can add your own signature next to ours.")}{" "}
                    <Link to="/quantum#key" className="font-medium text-accent underline underline-offset-4">
                      {t("Make a quantum key")}
                    </Link>
                  </p>
                )}
              </div>
            </Block>

            <section className="rounded-[14px] border border-line bg-panel-2 p-4">
              <div className="label mb-2.5 text-ink">{t("Cost")}</div>
              <dl className="space-y-1.5 text-[13px]">
                <Row k={t("Launch fee")} v={feeName} />
                {buyRaw > 0n && <Row k={t("First buy")} v={fmtCoin(fromUnits(buyRaw, quote.decimals), quote.symbol)} />}
                <Row k={t("Network fee, about")} v={fmtOkb(GAS_OKB * (kind === "tax" && buy?.clears ? 2 : 1))} />
                <div className="rule-dash my-2" />
                <Row k={t("Requests in your wallet")} v={asks === 1 ? t("1: the launch") : asks === 2 ? t("2: approve, launch") : t("3: wrap OKB, approve, launch")} strong />
              </dl>
              {feeShort && <p className="mt-3 border-t border-line pt-3 text-[12.5px] text-warn">{t("Your wallet holds {bal}: not enough for the launch fee.", { bal: fmtOkb(fromUnits(okb!)) })}</p>}
              {lp.error && !lp.loaded && <p className="mt-3 border-t border-line pt-3 text-[12.5px] text-warn">{t("Couldn't read the launchpad's terms from the network. Check your connection and reload.")}</p>}
            </section>

            <Button type="submit" size="lg" className="w-full" disabled={busy || quantum.busy || switching || (isConnected && !wrongNetwork && (!ready || !lp.loaded))}>
              {busy && <i className="blink size-1.5 rounded-full bg-current" />}
              {label}
            </Button>
            {(!terms.open || pins?.pinning === "off") && <p className="-mt-2 text-center text-[12.5px] text-warn">{t("Launches are switched off right now. Try again later.")}</p>}
            {missing.length > 0 && <p className="-mt-2 text-center text-[12.5px] text-muted">{t("Add {list} to launch your token.", { list: missing.join(t(", ")) })}</p>}
            {isConnected && short && <p className="-mt-2 text-center text-[12.5px] text-warn">{t("Not enough {sym} for the first buy. Lower it or clear it.", { sym: quote.symbol })}</p>}
            <p className="text-center text-[12px] text-subtle">
              {t("By continuing you accept the")}{" "}
              <Link to="/terms" target="_blank" className="underline underline-offset-2 hover:text-ink">
                {t("Terms")}
              </Link>{" "}
              {t("and")}{" "}
              <Link to="/privacy" target="_blank" className="underline underline-offset-2 hover:text-ink">
                {t("Privacy Policy")}
              </Link>
            </p>
          </fieldset>

          {status && (
            <div
              role={status.tone === "error" ? "alert" : "status"}
              className={cx("mt-4 flex items-start gap-2.5 rounded-[12px] border px-3.5 py-2.5 text-[13.5px]", status.tone === "error" ? "border-down/40 bg-down/10 text-down" : "border-line bg-panel-2 text-ink")}
            >
              {!status.tone && <i className="blink mt-[7px] size-1.5 shrink-0 rounded-full bg-accent" />}
              <span className="min-w-0 break-words">
                {status.text}
                {status.hash && (
                  <a href={explorerUrl.tx(status.hash)} target="_blank" rel="noreferrer" className="ml-1.5 underline underline-offset-2">
                    {t("View")}
                  </a>
                )}
              </span>
            </div>
          )}
        </form>

        <aside className="min-w-0 space-y-4 lg:sticky lg:top-[88px]">
          <Preview {...shown} />
          <PermitCard facts={facts} own={signOwn} />
          <Road {...shown} />
        </aside>
      </div>
      {quantum.dialogs}
    </div>
  );
}

/** Keeps holders + you at 100% or less: the one being moved wins, the other gives way. */
function fitSplit(s: { buy: string; sell: string; holders: string; creator: string }, other: "holders" | "creator") {
  const h = percentOf(s.holders);
  const c = percentOf(s.creator);
  if (!(h + c > 100)) return s;
  return { ...s, [other]: String(Math.max(0, +(100 - (other === "creator" ? h : c)).toFixed(2))) };
}

/** What went wrong, for the launch: our own server's answers first, then the general sentences. */
function launchError(t: ReturnType<typeof useT>, err: unknown, kind: ReturnType<typeof classifyTxError>): string {
  const e = err as { code?: string; status?: number };
  if (typeof e.status === "number") {
    if (e.status === 429) return t("Too many launches from your connection. Wait a few minutes and try again.");
    if (e.code === "clock") return t("Your device's clock is off, so the launch can't be dated. Set the time and try again.");
    if (e.code === "size" || e.code === "type" || e.code === "image") return t("The image couldn't be used. Pick another one.");
    if (e.code === "paused") return t("Launches are paused on our side right now. Nothing was sent. Try again later.");
    if (e.code === "pinning") return t("The image storage didn't answer. Nothing was sent. Try again in a minute.");
    return t("The server couldn't prepare the launch. Nothing was sent. Try again.");
  }
  if (err instanceof TypeError) return t("The connection dropped. Nothing was sent. Check your network and try again.");
  if (kind === "slippage") return t("The first buy would get fewer tokens than expected. Nothing was sent. Reload the page and try again.");
  return txErrorMessage(t, kind, shortError(err, t("The launch failed")));
}

function PairChip({ quote, on, off, thin, onClick }: { quote: Quote; on: boolean; off: boolean; thin?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      disabled={off}
      onClick={onClick}
      title={quote.name}
      className={cx(
        "inline-flex h-10 items-center gap-2 rounded-full border pr-3.5 pl-2 text-[13px] transition disabled:cursor-not-allowed disabled:opacity-35",
        on ? "border-accent/60 bg-accent-soft text-ink" : "border-line bg-panel-2 text-muted hover:border-line-2 hover:text-ink",
        thin && !on && "opacity-60",
      )}
    >
      <QuoteIcon quote={quote} className="size-6" />
      <span translate="no" className="font-semibold">
        {quote.address === NATIVE_QUOTE.address || quote.kind === "stable" ? quote.symbol : quote.ticker}
      </span>
    </button>
  );
}

function Row({ k, v, strong }: { k: string; v: ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className={strong ? "text-ink" : "text-muted"}>{k}</dt>
      <dd className={cx("num text-right", strong ? "text-[13.5px] text-ink" : "text-ink")}>{v}</dd>
    </div>
  );
}

/** Shares of a fee as one bar with its legend. */
function Split({ parts }: { parts: { share: number; cls: string; label: string }[] }) {
  return (
    <div>
      <div className="flex h-2.5 gap-[2px] overflow-hidden rounded-[4px]">
        {parts
          .filter((x) => x.share > 0)
          .map((x) => (
            <i key={x.label} className={cx("h-full transition-[flex-grow] duration-300", x.cls)} style={{ flexGrow: x.share, flexBasis: 0 }} />
          ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        {parts.map((x) => (
          <span key={x.label} className="flex items-center gap-1.5 text-[12px] text-muted">
            <i className={cx("size-2 rounded-[2px]", x.cls)} />
            {x.label} <span className="num text-ink">{fmtNum(x.share)}%</span>
          </span>
        ))}
      </div>
    </div>
  );
}
