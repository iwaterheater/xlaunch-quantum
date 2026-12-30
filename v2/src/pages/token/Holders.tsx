import { useState, type ReactNode } from "react";
import { useAccount } from "@/lib/chain/wallet";
import { cleanSymbol } from "@/components/token";
import { Badge, Button, cx, Empty, Skeleton } from "@/components/ui";
import { requestConnect } from "@/components/wallet";
import { BRAND } from "@/config/brand";
import { useMoney, useHolderStats } from "@/lib/api";
import { useT, type T } from "@/lib/i18n";
import type { HolderFilter, HolderRow } from "@/lib/types";
import { useFollowingHolders } from "./api";
import { num, pctStr, shareStr, signedWith, toneOf } from "./lib";
import { errMessage, useSession } from "@/lib/session";
import { Ident, openTrader } from "./TraderSheet";
import type { TokenFull } from "./types";
import { Note, thBase } from "./ui";

// Holders and everyone who traded: filters for the dev, wallets you follow, top profit and loss.

type Filter = HolderFilter;
const GRID = "grid grid-cols-[26px_minmax(190px,1.7fr)_1fr_1fr_1fr_1fr] items-center gap-3";
const txs = (t: T, n: number) => (n === 1 ? t("1 TX") : t("{n} TXs", { n }));

export function HoldersTab({ tk }: { tk: TokenFull }) {
  const t = useT();
  const money = useMoney();
  const { address } = useAccount();
  const { me, hasSession } = useSession();
  const [filter, setFilter] = useState<Filter>("all");
  const [asked, setAsked] = useState(false);
  const following = filter === "following";
  const base = useHolderStats(tk.address, following ? "all" : filter);
  const fol = useFollowingHolders(tk.address, hasSession || (following && asked));
  const cur = following ? fol : base;
  const counts = { ...(base.data?.counts ?? {}), ...((fol.data?.counts ?? {}) as Record<string, number>) } as Record<string, number | undefined>;
  const rows = cur.data?.rows ?? [];
  const sym = cleanSymbol(tk.symbol);

  const filters: { key: Filter; label: string; empty: string }[] = [
    { key: "all", label: t("All"), empty: t("No holders yet.") },
    { key: "dev", label: t("Dev"), empty: t("No dev wallets hold or traded this token.") },
    { key: "following", label: t("Following"), empty: t("Nobody you follow has traded this token yet.") },
    { key: "profit", label: t("Top profit"), empty: t("Nobody is in profit yet.") },
    { key: "loss", label: t("Top loss"), empty: t("Nobody is at a loss yet.") },
  ];
  const spec = filters.find((f) => f.key === filter)!;

  let gate: ReactNode = null;
  if (following && !address)
    gate = (
      <Note action={<Button size="sm" onClick={requestConnect}>{t("Log in")}</Button>}>{t("Log in to see which wallets you follow hold this token.")}</Note>
    );
  else if (following && !hasSession && !asked)
    gate = (
      <Note action={<Button size="sm" onClick={() => setAsked(true)}>{t("Sign in")}</Button>}>
        {t("Sign in once to see which wallets you follow hold this token. Your follow list stays private.")}
      </Note>
    );
  else if (following && fol.error)
    gate = (
      <Note action={<Button size="sm" variant="outline" onClick={() => fol.refetch()}>{t("Try again")}</Button>}>{errMessage(fol.error, t)}</Note>
    );

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="no-scrollbar flex max-w-full gap-1.5 overflow-x-auto">
          {filters.map((f) => {
            const n = counts[f.key];
            const on = filter === f.key;
            return (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilter(f.key)}
                aria-pressed={on}
                className={cx(
                  "flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 font-mono text-[11px] tracking-[0.06em] uppercase transition",
                  on ? "border-ink bg-ink text-bg" : "border-line bg-panel-2 text-muted hover:border-line-2 hover:text-ink",
                )}
              >
                {f.label}
                {n !== undefined && <span className={cx("num text-[10.5px]", on ? "opacity-70" : "text-subtle")}>{n}</span>}
              </button>
            );
          })}
        </div>
        {base.data && base.data.counts.all ? (
          <span className="num text-[12px] text-muted">
            {t("Top 10 hold")} <b className="font-medium text-ink">{base.data.top10.toFixed(1)}%</b>
          </span>
        ) : null}
      </div>
      {!gate &&
        cur.data &&
        (filter === "all"
          ? cur.data.rows.length > (counts.all ?? 0) &&
            (counts.all ?? 0) < 100 && (
              <p className="mb-2 text-[12px] text-muted">
                {t("{n} wallets hold this token. The pool and burned tokens are listed too and are not counted.", { n: (counts.all ?? 0).toLocaleString("en-US") })}
              </p>
            )
          : cur.data.rows.length > 0 && (
              <p className="mb-2 text-[12px] text-muted">{t("Wallets that traded this token, including those that have sold everything. That is why there can be more here than under All.")}</p>
            ))}
      {gate ??
        (cur.isLoading ? (
          <Skeleton className="h-40" />
        ) : cur.error ? (
          <Empty title={t("Couldn't load holders")} sub={errMessage(cur.error, t)} />
        ) : rows.length ? (
          <>
            <div className="overflow-x-auto rounded-[12px] border border-line">
              <div className="min-w-[780px]">
                <div className={cx(GRID, "bg-panel-2 px-4 py-2.5")}>
                  <span className={thBase}>#</span>
                  <span className={thBase}>{t("Holder")}</span>
                  <span className={cx(thBase, "text-right")}>{t("Holding")}</span>
                  <span className={cx(thBase, "text-right")}>{t("Total PnL")}</span>
                  <span className={cx(thBase, "text-right")}>{t("Bought")}</span>
                  <span className={cx(thBase, "text-right")}>{t("Sold")}</span>
                </div>
                {rows.map((r, i) => (
                  <Row key={r.address} r={r} rank={i + 1} me={me} sym={sym} money={money} />
                ))}
              </div>
            </div>
            <p className="mt-2 px-1 text-[11.5px] leading-relaxed text-subtle">{t("Holding value: what selling all of it now would bring, after fees and price impact.")}</p>
          </>
        ) : (
          <Empty title={spec.empty} />
        ))}
    </div>
  );
}

/** Less than one token of a billion: what rounding leaves, not a transfer worth a line. */
const DUST = 1;

/** Tokens that came or went by transfer rather than by a trade. */
function Moved({ amount, alone }: { amount: number; alone?: boolean }) {
  const t = useT();
  const out = amount < 0;
  return (
    <span className={cx("num block truncate", alone ? "text-[13px]" : "text-[11px] text-muted")} title={out ? t("Sent to other wallets, not sold") : t("Received from other wallets, not bought")}>
      {out ? "↗" : "↙"} {num(Math.abs(amount))} {out ? t("sent out") : t("received")}
    </span>
  );
}

/** What an address is, for the ones that aren't people (api/src/views.ts names them). */
const LABELS: Record<string, (t: T) => string> = {
  "Uniswap pool": (t) => t("Uniswap pool"),
  "bonding curve": (t) => t("curve"),
  "fees to pay out": (t) => t("fees to pay out"),
  dividends: (t) => t("dividends"),
  "LP locker": (t) => t("liquidity locker"),
  "XLaunch router": (t) => t("{brand} router", { brand: BRAND }),
  burn: (t) => t("burned"),
  dev: (t) => t("dev"),
};
const POOLS = new Set(["Uniswap pool", "bonding curve"]);

function Row({ r, rank, me, sym, money }: { r: HolderRow; rank: number; me: string; sym: string; money: (x: number) => string }) {
  const t = useT();
  const traded = r.buys + r.sells > 0;
  const tone = toneOf(r.pnl);
  const dash = <span className="text-[13px] text-subtle">—</span>;
  const open = () => openTrader(r.address, r.profile);
  return (
    <div
      role="link"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => e.key === "Enter" && open()}
      className={cx(GRID, "group cursor-pointer border-t border-line px-4 py-2.5 transition-colors hover:bg-panel-2")}
    >
      <span className="num text-[12px] text-subtle">{rank}</span>
      <span className="min-w-0">
        <Ident address={r.address} profile={r.profile} size={28} className="max-w-full text-[13.5px] group-hover:text-accent" />
        {(r.label || r.address === me) && (
          <span className="mt-1 flex flex-wrap gap-1 pl-9">
            {r.address === me && <Badge tone="accent">{t("You")}</Badge>}
            {r.label &&
              (POOLS.has(r.label) ? (
                <Badge tone="up">
                  <i className="inline-block size-1.5 rounded-full bg-up" />
                  {LABELS[r.label](t)}
                </Badge>
              ) : (
                <Badge>{LABELS[r.label]?.(t) ?? r.label}</Badge>
              ))}
          </span>
        )}
      </span>
      <span className="min-w-0 text-right">
        <span className="num block text-[13.5px]">{r.balance > 0 ? shareStr(r.share) : t("Sold out")}</span>
        <span className="num block truncate text-[11.5px] text-subtle" title={`${r.balance.toLocaleString("en-US")} ${sym}`}>
          {r.balance > 0 ? (r.contract ? num(r.balance) : `${money(r.value)} · ${num(r.balance)}`) : "—"}
        </span>
      </span>
      <span className="min-w-0 text-right">
        {traded ? (
          <>
            <span className={cx("num block text-[13.5px]", tone)}>{signedWith(money, r.pnl)}</span>
            <span className={cx("num block text-[11.5px]", tone)}>{pctStr(r.pnlPct)}</span>
          </>
        ) : (
          dash
        )}
      </span>
      <span className="min-w-0 text-right">
        {r.buys > 0 ? (
          <>
            <span className="num block text-[13px] text-up">{money(r.spent)}</span>
            <span className="num block truncate text-[11.5px] text-subtle">
              {num(r.bought)} · {txs(t, r.buys)}
            </span>
            {r.moved > DUST && <Moved amount={r.moved} />}
          </>
        ) : r.moved > DUST && !r.contract ? (
          <Moved amount={r.moved} alone />
        ) : (
          dash
        )}
      </span>
      <span className="min-w-0 text-right">
        {r.sells > 0 ? (
          <>
            <span className="num block text-[13px] text-down">{money(r.received)}</span>
            <span className="num block truncate text-[11.5px] text-subtle">
              {num(r.sold)} · {txs(t, r.sells)}
            </span>
            {r.moved < -DUST && <Moved amount={r.moved} />}
          </>
        ) : r.moved < -DUST && !r.contract ? (
          <Moved amount={r.moved} alone />
        ) : (
          dash
        )}
      </span>
    </div>
  );
}
