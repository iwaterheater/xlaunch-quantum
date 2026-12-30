import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { cleanSymbol } from "@/components/token";
import { cx, QuoteIcon } from "@/components/ui";
import { requestConnect } from "@/components/wallet";
import { SUPPLY, V3_FEE_BPS } from "@/config/contracts";
import { explorerUrl, NETWORK } from "@/config/network";
import { useQuoteUsd } from "@/lib/api";
import { chain } from "@/lib/chain/client";
import { canRoute } from "@/lib/chain/swap";
import { fromUnits, toUnits, trimDecimals, unitsText } from "@/lib/chain/units";
import { useT } from "@/lib/i18n";
import { buyPresetsOf, isNative, NATIVE_QUOTE, tokenQuote, type Quote } from "@/lib/quote";
import { decimalInput, DEFAULT_PRESETS, MAX_SLIPPAGE, num, presets as presetStore, slippage, SLIPPAGE_WARN, type Presets } from "./lib";
import { ROUTE_ASK, ROUTE_WARN, useTrade, type Side, type Via } from "./trade";
import type { TokenFull } from "./types";
import { useSeconds } from "./ui";

// Buy and sell a coin where it trades now: its Uniswap pool, or its curve before graduation. The reads and the sending
// live in useTrade (trade.ts). Buys are typed in OKB or in the coin's pair, sells in the coin.

type Section = "buy" | "sell" | "slip";

/** The phone's Buy / Sell bar (Token.tsx) asks for a side with this event and scrolls the panel into view. */
export const TRADE_SIDE_EVENT = "xl:trade-side";
export const TRADE_PANEL_ID = "trade-panel";

/** OKB the Max button leaves for the network fee: a trade that graduates its coin burns up to 5M gas, and there should
 *  be some left to sell with. */
const GAS_KEPT = 10_000_000n;
function useGasReserve() {
  const { data } = useQuery({ queryKey: ["gas-price"], queryFn: () => chain().getGasPrice(), staleTime: 60_000, refetchInterval: 60_000 });
  const wei = (data ?? 100_000_000n) * GAS_KEPT;
  const least = 10n ** 14n; // 0.0001 OKB
  return wei > least ? wei : least;
}

export function TradePanel({ tk }: { tk: TokenFull }) {
  const t = useT();
  const [side, setSide] = useState<Side>("buy");
  const [input, setInput] = useState("");
  const slip = slippage.use();
  const p = presetStore.use();
  const [editing, setEditing] = useState<Section | null>(null);
  const [status, setStatus] = useState<{ tone: "pending" | "ok" | "error"; text: string; hash?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  /** "I see that most of this is lost on the way": asked for once per amount. */
  const [accepted, setAccepted] = useState("");
  const reset = () => {
    setInput("");
    setStatus(null);
    setEditing(null);
  };
  useEffect(() => {
    const on = (e: Event) => {
      const s = (e as CustomEvent<Side>).detail;
      if (s !== "buy" && s !== "sell") return;
      setSide((was) => {
        if (was !== s) reset();
        return s;
      });
    };
    addEventListener(TRADE_SIDE_EVENT, on);
    return () => removeEventListener(TRADE_SIDE_EVENT, on);
  }, []);

  const pair = tokenQuote(tk);
  /** On a pair other than OKB, buys can pay with OKB and sells be paid in it, through Uniswap pools to the pair. */
  const choice = !isNative(pair) && canRoute(pair.address);
  const [inOkb, setInOkb] = useState(true);
  const via: Via = isNative(pair) || (choice && inOkb) ? "okb" : "pair";
  const pay = via === "okb" ? NATIVE_QUOTE : pair;
  const payUsd = useQuoteUsd(pay.address);
  const buy = side === "buy";
  const inDecimals = buy ? pay.decimals : 18;
  const amount = toUnits(input, inDecimals);
  const tr = useTrade(tk, side, amount, slip, via);
  const sym = cleanSymbol(tk.symbol);
  const outSym = buy ? sym : pay.symbol;
  /** What the trade gives, as a number: coins for a buy, the pair's token or OKB for a sell. */
  const outN = (x: bigint) => fromUnits(x, buy ? 18 : pay.decimals);
  const shown = (x: bigint) => trimDecimals(unitsText(x, pay.decimals), pay.decimals < 18 ? pay.decimals : 5);
  const gas = useGasReserve();
  const reserve = via === "okb" ? gas : 0n;
  const now = useSeconds(tr.capEndsAt !== null);

  const loss = tr.routeLoss ?? 0;
  const costly = amount > 0n && loss >= ROUTE_ASK;
  const agreed = accepted === `${side}:${input}`;

  const label = !tr.wallet
    ? t("Connect wallet")
    : tr.wrongChain
      ? t("Switch to {chain}", { chain: NETWORK.name })
      : !amount
        ? t("Enter an amount")
        : tr.insufficient
          ? t("Insufficient {s}", { s: buy ? pay.symbol : sym })
          : tr.noMarket
            ? t("No market for this amount")
            : tr.overLimit
              ? t("Over the wallet limit")
              : !buy && tr.needsApprove
                ? t("Approve & sell {s}", { s: sym })
                : buy && tr.needsApprove
                  ? t("Approve & buy {s}", { s: sym })
                  : buy
                    ? t("Buy {s}", { s: sym })
                    : t("Sell {s}", { s: sym });

  const go = async () => {
    if (!tr.wallet) return requestConnect();
    setBusy(true);
    setStatus({ tone: "pending", text: t("Preparing…") });
    try {
      const r = await tr.execute(side, amount, slip, (text, hash) => setStatus({ tone: "pending", text, hash }), agreed);
      if (r.kind === "ok") {
        setInput("");
        setStatus({
          tone: "ok",
          text: r.received !== undefined ? t("Sold! You received {eth}.", { eth: `${num(r.received)} ${pay.symbol}` }) : buy ? t("Bought!") : t("Sold!"),
          hash: r.hash,
        });
      } else if (r.kind === "cancelled") setStatus(null);
      else setStatus({ tone: "error", text: r.text, hash: r.hash });
    } finally {
      setBusy(false);
    }
  };

  const tax = tk.tax ? (buy ? tk.tax.buy_bps : tk.tax.sell_bps) / 100 : 0;
  // on the OKB pair the curve's router swaps OKB for a stable and back to get wrapped OKB: two fees of 0.05%
  const wrap = isNative(pair) && tr.venue === "curve" ? " + 0.1%" : "";
  const feeText =
    tr.venue === "v3"
      ? t("{p}% pool fee ({c}% of it to the creator)", { p: V3_FEE_BPS / 100, c: tk.creator_share_bps / 100 })
      : tr.venue === "curve"
        ? t("{f}% curve fee + {p}% tax", { f: (tk.tax?.curve_fee_bps ?? 0) / 100, p: tax }) + wrap
        : t("0.3% pool fee + {p}% tax", { p: tax });
  const preset = "num h-8 rounded-full border border-line bg-panel-2 text-[12.5px] transition hover:border-line-2 hover:text-ink text-muted";

  return (
    // clear of the sticky header when the phone's Buy / Sell bar scrolls to it
    <div id={TRADE_PANEL_ID} className="panel frame scroll-mt-[84px] p-4 sm:p-5">
      <div className="relative grid grid-cols-2 rounded-full border border-line bg-panel-2 p-0.5">
        <span
          className={cx("absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded-full transition-transform duration-300", buy ? "bg-up" : "translate-x-full bg-down")}
          aria-hidden
        />
        {(["buy", "sell"] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => {
              setSide(s);
              reset();
            }}
            className={cx(
              "relative z-10 h-9 rounded-full text-[14px] font-semibold transition-colors",
              side === s ? "text-bg" : s === "buy" ? "text-muted hover:text-up" : "text-muted hover:text-down",
            )}
          >
            {s === "buy" ? t("Buy") : t("Sell")}
          </button>
        ))}
      </div>

      {choice && (
        <div className="mt-3 flex items-center justify-between gap-2">
          <span className="label text-[10px]">{buy ? t("Pay with") : t("Receive in")}</span>
          <div className="flex gap-0.5 rounded-full border border-line bg-panel-2 p-0.5" role="group" aria-label={buy ? t("Pay with") : t("Receive in")}>
            {[NATIVE_QUOTE, pair].map((q) => {
              const on = isNative(q) === inOkb;
              return (
                <button
                  key={q.address}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    if (on) return;
                    setInOkb(isNative(q));
                    if (buy) setInput("");
                  }}
                  className={cx(
                    "inline-flex items-center gap-1.5 rounded-full py-1 pr-2.5 pl-1.5 text-[12px] transition",
                    on ? "bg-panel text-ink shadow-[0_0_0_1px_var(--line-2)]" : "text-muted hover:text-ink",
                  )}
                >
                  <QuoteIcon quote={q} className="size-4" />
                  {q.symbol}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="mt-4 flex items-center justify-between gap-2 text-[12px]">
        <span className="label min-w-0 text-[10px] leading-[1.35]">{tr.venue === "curve" ? t("On the curve") : tr.graduated ? t("Graduated · liquidity locked") : t("Uniswap pool · liquidity locked")}</span>
        <span className="num shrink-0 text-muted">
          {t("Balance")} <b className="font-medium text-ink">{buy ? `${shown(tr.payBal ?? 0n)} ${pay.symbol}` : `${num(fromUnits(tr.coinBal ?? 0n))} ${sym}`}</b>
        </span>
      </div>

      <label className="mt-2 flex items-center rounded-[16px] border border-line bg-panel-2 px-4 transition focus-within:border-accent">
        <input
          inputMode="decimal"
          value={input}
          onChange={(e) => {
            const v = decimalInput(e.target.value);
            // at most the decimals of what is typed: the pair's token or OKB for a buy, the coin (18) for a sell
            if (v !== null && (v.split(".")[1] ?? "").length <= inDecimals) setInput(v);
          }}
          placeholder="0.0"
          aria-label={t("Amount in {s}", { s: buy ? pay.symbol : sym })}
          className="num h-14 w-full min-w-0 bg-transparent text-[24px] outline-none placeholder:text-subtle"
        />
        {buy ? (
          <span translate="no" className="label inline-flex shrink-0 items-center gap-1.5 rounded-[6px] border border-line-2 py-1 pr-2 pl-1 text-[10.5px] text-ink normal-case">
            <QuoteIcon quote={pay} className="size-4" />
            {pay.symbol}
          </span>
        ) : (
          <span className="label shrink-0 rounded-[6px] border border-line-2 px-2 py-1 text-[10.5px] text-ink">{sym}</span>
        )}
      </label>

      <div className="mt-2.5 grid grid-cols-[repeat(4,minmax(0,1fr))_34px] gap-1.5">
        {buy
          ? buyAmounts(p, pay, payUsd).map((v, i) => (
              <button key={i} type="button" className={preset} onClick={() => setInput(v)}>
                {v}
              </button>
            ))
          : p.sell.map((v, i) => (
              <button key={i} type="button" className={preset} onClick={() => setInput(unitsText(((tr.coinBal ?? 0n) * BigInt(Math.round(v * 100))) / 10000n))}>
                {v}%
              </button>
            ))}
        <EditButton active={editing === side} label={buy ? t("Edit buy amounts") : t("Edit sell amounts")} onClick={() => setEditing((e) => (e === side ? null : side))} />
      </div>
      {editing === side && (
        <PresetEditor section={side} presets={p} quote={pay} usd={payUsd} onCancel={() => setEditing(null)} onSave={(np) => (presetStore.set(np), setEditing(null))} />
      )}
      {buy && tr.payBal !== undefined && tr.payBal > reserve && (
        <button type="button" onClick={() => setInput(trimDecimals(unitsText(tr.payBal! - reserve, pay.decimals), pay.decimals < 18 ? pay.decimals : 6))} className="label mt-2 text-[10px] hover:text-ink">
          {t("Use max")}
        </button>
      )}

      <dl className="mt-4 space-y-2 rounded-[12px] border border-line bg-panel-2 px-3.5 py-3 text-[12.5px]">
        <Row k={t("You receive")} v={tr.out !== undefined ? `≈ ${num(outN(tr.out))} ${outSym}` : "—"} strong />
        <Row k={t("Min. received ({p}% slippage)", { p: slip / 100 })} v={tr.minReceived ? `${num(outN(tr.minReceived))} ${outSym}` : "—"} warn={slip > SLIPPAGE_WARN} />
        <Row
          k={t("Price impact")}
          v={tr.impact === undefined ? "—" : tr.impact < 0.0001 ? "<0.01%" : `${(tr.impact * 100).toFixed(2)}%`}
          warn={tr.impact !== undefined && tr.impact >= 0.05}
        />
        <Row k={t("Fee")} v={feeText} />
        {tr.bridge && <Row k={t("Route")} v={(buy ? [...tr.bridge, pair.ticker, sym] : [sym, pair.ticker, ...[...tr.bridge].reverse()]).join(" → ")} />}
        {loss >= 0.005 && <Row k={t("Lost between OKB and {s}", { s: pair.symbol })} v={`${(loss * 100).toFixed(1)}%`} warn={loss >= ROUTE_WARN} />}
        {tr.refund > 0n && <Row k={t("Returned (the curve sold out)")} v={`${shown(tr.refund)} ${pair.symbol === "OKB" ? "WOKB" : pair.symbol}`} />}
      </dl>
      {tr.noMarket && tr.routed && (
        <p className="mt-2 text-[12.5px] leading-snug text-warn">
          {buy
            ? t("No pool can swap this much OKB into {s} right now. Pay with {s} instead.", { s: pair.symbol })
            : t("No pool can swap this much {s} into OKB right now. Receive {s} instead.", { s: pair.symbol })}
        </p>
      )}
      {tr.late && <p className="mt-2 text-[12.5px] leading-snug text-warn">{t("The network didn't answer. It retries on its own.")}</p>}
      {costly && (
        <label className="mt-2 flex cursor-pointer items-start gap-2 rounded-[10px] border border-down/30 bg-down/10 px-3 py-2 text-[12.5px] leading-snug text-down">
          <input type="checkbox" checked={agreed} onChange={(e) => setAccepted(e.target.checked ? `${side}:${input}` : "")} className="mt-0.5 size-4 shrink-0 accent-[var(--down)]" />
          <span>
            {buy
              ? t("{p}% of this buy would be lost swapping OKB into {s}: its pools hold too little. Pay with {s} instead, or tick this to buy anyway.", { p: Math.round(loss * 100), s: pair.symbol })
              : t("{p}% of this sell would be lost swapping {s} into OKB: its pools hold too little. Receive {s} instead, or tick this to sell anyway.", { p: Math.round(loss * 100), s: pair.symbol })}
          </span>
        </label>
      )}
      {tr.graduates && <p className="mt-2 text-[12.5px] font-medium text-up">{t("This buy takes the last tokens off the curve and graduates it: a Uniswap pool opens and the pool's shares are burned for good.")}</p>}
      {buy && tr.cap !== null && tr.capEndsAt !== null && (
        <p className={cx("mt-2 text-[12px] leading-snug", tr.overLimit ? "text-down" : "text-muted")}>
          {t("Right after launch one wallet may hold at most {p}% of the supply. The limit lifts in about {time}.", {
            p: Number(((tr.cap / SUPPLY) * 100).toFixed(1)),
            time: clock(tr.capEndsAt - now),
          })}
        </p>
      )}

      <div className="mt-4 flex items-center justify-between gap-2 text-[12.5px]">
        <button
          type="button"
          onClick={() => setEditing((e) => (e === "slip" ? null : "slip"))}
          className={cx("inline-flex items-center gap-1.5 transition", editing === "slip" ? "text-ink" : "text-muted hover:text-ink")}
          title={t("Edit slippage options")}
        >
          {t("Slippage")} <Pencil />
        </button>
        <div className="flex gap-0.5 rounded-full border border-line bg-panel-2 p-0.5">
          {p.slip.map((v, i) => (
            <button
              key={i}
              type="button"
              onClick={() => slippage.set(v)}
              className={cx("num rounded-full px-2 py-0.5 text-[12px] transition", slip === v ? "bg-panel text-ink shadow-[0_0_0_1px_var(--line-2)]" : "text-muted hover:text-ink")}
            >
              {v / 100}%
            </button>
          ))}
        </div>
      </div>
      {slip > SLIPPAGE_WARN && (
        <p className="mt-2 text-[12px] leading-snug text-down">
          {t("High slippage: a bot that orders transactions around yours can take up to {p}% of this trade.", { p: slip / 100 })}
        </p>
      )}
      {editing === "slip" && (
        <PresetEditor section="slip" presets={p} quote={pay} usd={payUsd} onCancel={() => setEditing(null)} onSave={(np) => (presetStore.set(np), setEditing(null))} />
      )}

      {!!tr.wallet && buy && tr.payBal === 0n && (
        <p className="mt-4 rounded-[10px] border border-line bg-panel-2 px-3.5 py-2.5 text-[12.5px] text-muted">
          {t("Your wallet has no {sym} yet.", { sym: pay.symbol })} {t("Send some to this wallet from an exchange or another wallet.")}
        </p>
      )}

      <button
        type="button"
        onClick={go}
        disabled={busy || (!!tr.wallet && !tr.wrongChain && (!amount || tr.insufficient || tr.overLimit || tr.noMarket || tr.unpriced || (costly && !agreed)))}
        className={cx(
          "mt-4 h-10 w-full rounded-full text-[14.5px] font-semibold text-bg transition disabled:cursor-not-allowed disabled:opacity-40",
          buy ? "bg-up hover:opacity-90" : "bg-down hover:opacity-90",
        )}
      >
        {busy ? t("Processing…") : label}
      </button>

      {status && (
        <div
          role="status"
          className={cx(
            "mt-3 flex items-start gap-2 rounded-[10px] border px-3 py-2.5 text-[12.5px] leading-snug",
            status.tone === "ok" ? "border-up/30 text-up" : status.tone === "error" ? "border-down/30 bg-down/5 text-down" : "border-line text-muted",
          )}
        >
          {status.tone === "pending" && <span className="blink mt-1 inline-block size-1.5 shrink-0 rounded-full bg-accent" />}
          <span className="min-w-0 flex-1">
            {status.text}
            {status.hash && (
              <>
                {" "}
                <a href={explorerUrl.tx(status.hash)} target="_blank" rel="noreferrer" className="whitespace-nowrap underline underline-offset-2 hover:text-ink">
                  {t("View on explorer ↗")}
                </a>
              </>
            )}
          </span>
          {status.tone !== "pending" && (
            <button type="button" onClick={() => setStatus(null)} aria-label={t("Close")} className="shrink-0 text-muted hover:text-ink">
              ✕
            </button>
          )}
        </div>
      )}

      {!tr.graduated && tr.toGraduate !== undefined && (
        <p className="mt-3 text-center text-[12px] text-muted">{t("{n} {sym} more graduates this token", { n: num(tr.toGraduate), sym: pair.symbol })}</p>
      )}
    </div>
  );
}

/** Seconds as "5:07". */
const clock = (sec: number) => {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

function Row({ k, v, strong, warn }: { k: string; v: string; strong?: boolean; warn?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted">{k}</dt>
      <dd className={cx("num text-right", strong ? "font-medium text-ink" : warn ? "text-down" : "text-ink")}>{v}</dd>
    </div>
  );
}

const Pencil = () => (
  <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M4 20h4L19 9l-4-4L4 16Z" />
    <path d="m13.5 6.5 4 4" />
  </svg>
);

function EditButton({ active, label, onClick }: { active: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={cx("grid h-8 place-items-center rounded-full border transition", active ? "border-ink text-ink" : "border-line text-muted hover:border-line-2 hover:text-ink")}
    >
      <Pencil />
    </button>
  );
}

/** The four buy amounts for a pair: the ones someone set, else the pair's defaults. */
function buyAmounts(p: Presets, q: Quote, usd: number): string[] {
  const own = p.buy[q.symbol];
  return own?.length === 4 ? own : buyPresetsOf(q, usd);
}

/** Edits one row of presets: four buy amounts (in what the buy pays with), four sell percentages or four slippage
 *  options. */
function PresetEditor({
  section,
  presets,
  quote,
  usd,
  onSave,
  onCancel,
}: {
  section: Section;
  presets: Presets;
  quote: Quote;
  usd: number;
  onSave: (p: Presets) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const toStrings = (p: Presets) => (section === "slip" ? p.slip.map((x) => String(x / 100)) : section === "buy" ? buyAmounts(p, quote, usd) : p.sell.map(String));
  const [vals, setVals] = useState(() => toStrings(presets));
  const spec = {
    buy: { label: t("Buy amounts"), unit: quote.symbol, ok: (x: number) => x > 0 && x <= 100_000 },
    sell: { label: t("Sell amounts"), unit: t("% of balance"), ok: (x: number) => x > 0 && x <= 100 },
    slip: { label: t("Slippage options"), unit: t("% (at most {max})", { max: MAX_SLIPPAGE / 100 }), ok: (x: number) => x >= 0.01 && x <= MAX_SLIPPAGE / 100 },
  }[section];
  const valid = vals.every((v) => spec.ok(Number(v)));
  const save = () => {
    if (section === "buy") return onSave({ ...presets, buy: { ...presets.buy, [quote.symbol]: vals.map((v) => String(Number(v))) } });
    onSave({ ...presets, [section]: section === "sell" ? vals.map(Number) : vals.map((v) => Math.round(Number(v) * 100)) });
  };
  return (
    <div className="mt-2 rounded-[12px] border border-line bg-panel-2 p-3">
      <div className="mb-2 flex justify-between text-[12px]">
        <span className="font-medium">{spec.label}</span>
        <span className={valid ? "text-muted" : "text-down"}>{valid ? spec.unit : t("Check the values")}</span>
      </div>
      <div className="grid grid-cols-4 gap-1.5">
        {vals.map((v, i) => (
          <input
            key={i}
            inputMode="decimal"
            autoFocus={i === 0}
            value={v}
            aria-label={`${spec.label} ${i + 1}`}
            onChange={(e) => {
              const x = decimalInput(e.target.value);
              if (x !== null) setVals(vals.map((o, j) => (j === i ? x : o)));
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && valid) save();
              if (e.key === "Escape") onCancel();
            }}
            className="num h-9 w-full min-w-0 rounded-full border border-line bg-panel px-2 text-center text-[13px] outline-none focus:border-accent"
          />
        ))}
      </div>
      <div className="mt-2.5 flex items-center justify-between">
        <button
          type="button"
          onClick={() => setVals(toStrings(DEFAULT_PRESETS))}
          className="label text-[10px] hover:text-ink"
        >
          {t("Default")}
        </button>
        <div className="flex gap-1.5">
          <button type="button" onClick={onCancel} className="label h-8 rounded-full px-3 text-[10px] hover:text-ink">
            {t("Cancel")}
          </button>
          <button type="button" disabled={!valid} onClick={save} className="label h-8 rounded-full bg-ink px-3.5 text-[10px] text-bg hover:opacity-90 disabled:opacity-40">
            {t("Save")}
          </button>
        </div>
      </div>
    </div>
  );
}
