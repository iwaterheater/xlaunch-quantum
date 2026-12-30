import { useState } from "react";
import { Link } from "react-router";
import { TxLine, useTxAction } from "@/components/tx";
import { cleanSymbol } from "@/components/token";
import { Button, cx, TokenImage } from "@/components/ui";
import { explorerUrl, NETWORK } from "@/config/network";
import { useMoney } from "@/lib/api";
import { fmtCoin, fmtInt, fmtNum, fmtOkb, shortAddr } from "@/lib/format";
import { useT } from "@/lib/i18n";
import type { CreatorFeeRow, User } from "@/lib/types";
import { collectManyData } from "../token/Claim";
import { Ago } from "../token/ui";

// Creator fees of the tokens this wallet launched or is paid for, and, for the wallet itself, collecting them. A V3
// token's pool keeps the fee until somebody collects it from the locker that holds its liquidity: one transaction covers
// every token of the same locker, and tokens launched before a factory change live in an older one. Dividend tokens pay
// their creator inside every trade, so there is nothing to collect. Totals are in OKB; a token's row is in its pair.

type Fees = User["creatorFees"];
/** Positions one transaction collects at most, to stay far from the block's gas limit. */
const BATCH = 20;

export const waits = (x: CreatorFeeRow) => x.mine && !x.auto && x.unclaimed_native > 0;

/** The transactions that collect these tokens: by locker, twenty positions each. */
export function batches(rows: CreatorFeeRow[]) {
  const by = new Map<string, CreatorFeeRow[]>();
  for (const x of rows) by.set(x.locker, [...(by.get(x.locker) ?? []), x]);
  return [...by].flatMap(([locker, list]) => Array.from({ length: Math.ceil(list.length / BATCH) }, (_, i) => ({ locker, rows: list.slice(i * BATCH, (i + 1) * BATCH) })));
}

const rowGrid = "grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1.5 px-4 sm:grid-cols-[minmax(0,1fr)_56px_128px_112px_96px] sm:items-center";

export function CreatorFees({ fees, owner, expanded }: { fees: Fees; owner: boolean; expanded?: boolean }) {
  const t = useT();
  const money = useMoney();
  const { busy, wrongNetwork, status, run } = useTxAction();
  const [open, setOpen] = useState(!!expanded);

  const { tokens, claims, claimCount, claimed } = fees;
  if (!tokens.length && !claimCount) return null;

  const open_ = tokens.filter(waits);
  const toClaim = open_.reduce((a, x) => a + x.unclaimed, 0);
  // what dividend tokens paid on their own counts as claimed too
  const paid = tokens.filter((x) => x.auto && x.mine).reduce((a, x) => a + x.claimed, 0);
  const got = claimed + paid;
  const sorted = [...tokens].sort((a, b) => Number(waits(b)) - Number(waits(a)) || b.unclaimed - a.unclaimed || b.earned - a.earned);

  async function claim(rows: CreatorFeeRow[]) {
    const jobs = batches(rows);
    for (const [i, job] of jobs.entries()) {
      const sum = job.rows.reduce((a, x) => a + x.unclaimed, 0);
      const ok = await run({
        title: jobs.length > 1 ? t("Claiming fees, {i} of {n}", { i: i + 1, n: jobs.length }) : t("Claiming fees"),
        tx: { to: job.locker, data: collectManyData(job.rows.map((x) => x.position_id)) },
        done: job.rows.some((x) => x.vault) ? t("Claimed about {a}. What goes to your vault is in the vault.", { a: money(sum) }) : t("Claimed about {a} to your wallet.", { a: money(sum) }),
      });
      if (!ok) return;
    }
  }

  return (
    <section className="panel p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="label">{t("Creator fees")}</div>
          <div className="display num mt-1.5 text-[28px] leading-none">{money(got + toClaim)}</div>
          <div className="num mt-1 text-[12.5px] text-muted">{t("{a} earned in all", { a: fmtOkb(got + toClaim) })}</div>
        </div>
        {owner && (
          <Button onClick={() => claim(open_)} disabled={busy || (!wrongNetwork && !open_.length)}>
            {busy ? t("Claiming…") : wrongNetwork ? t("Switch to {chain}", { chain: NETWORK.name }) : open_.length ? t("Claim {a}", { a: money(toClaim) }) : t("Nothing to claim")}
          </Button>
        )}
      </div>
      <TxLine status={status} />
      {owner && tokens.some((x) => x.vault && x.mine) && (
        <Link to="/quantum#vault" className="mt-2 inline-block text-[13px] text-accent hover:underline">
          {t("Fees that went to your vault are taken out on the Quantum page")} →
        </Link>
      )}

      <div className="mt-4 grid grid-cols-3 gap-2">
        {[
          [t("To claim"), fmtOkb(toClaim)],
          [t("Received"), fmtOkb(got)],
          [t("Claims"), fmtInt(claimCount)],
        ].map(([k, v]) => (
          <div key={k} className="min-w-0 rounded-[10px] border border-line bg-panel-2 px-2.5 py-2.5 sm:px-3">
            <div className="label truncate text-[9.5px]">{k}</div>
            <div className="num mt-0.5 text-[12.5px] leading-tight font-medium sm:text-[13.5px]">{v}</div>
          </div>
        ))}
      </div>
      {claims[0] && (
        <p className="mt-2.5 text-[12px] text-muted">
          {t("Last claimed")} <Ago ts={claims[0].ts} suffix />
        </p>
      )}

      {open && tokens.length > 0 && (
        <div className="mt-4">
          <div className="label">
            {t("Tokens")} · {fmtInt(tokens.length)}
          </div>
          <div className="no-scrollbar mt-2 max-h-[520px] overflow-y-auto rounded-[12px] border border-line">
            <div className={cx(rowGrid, "label sticky top-0 z-10 hidden bg-panel-2 py-2.5 text-[10px] sm:grid")}>
              <span>{t("Token")}</span>
              <span>{t("Fee")}</span>
              <span className="text-right">{t("To claim")}</span>
              <span className="text-right">{t("Received")}</span>
              <span />
            </div>
            {sorted.map((x) => (
              <Row key={x.address} x={x} busy={busy} onClaim={owner && waits(x) ? () => claim([x]) : undefined} />
            ))}
          </div>
          {tokens.some((x) => x.auto) && <p className="mt-2 text-[12px] text-muted">{t("Dividend tokens pay their creator inside every trade, so there is nothing to claim for them.")}</p>}
        </div>
      )}

      {open && claims.length > 0 && (
        <div className="mt-4">
          <div className="label">{t("Claim history")}</div>
          <ul className="no-scrollbar mt-2 max-h-[220px] overflow-y-auto">
            {claims.map((c) => (
              <li key={c.tx_hash} className="num flex items-center justify-between gap-3 border-t border-line py-2 text-[12.5px] first:border-t-0">
                <Ago ts={c.ts} suffix className="text-muted" />
                <span className="font-medium">{c.amount_native !== null && c.quote_symbol ? fmtCoin(c.amount_native, c.quote_symbol) : fmtOkb(c.amount)}</span>
                <a href={explorerUrl.tx(c.tx_hash)} target="_blank" rel="noreferrer" className="label text-[10px] hover:text-ink">
                  {t("Tx ↗")}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!expanded && (
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="label mt-3 flex w-full items-center justify-center gap-2 rounded-[10px] py-2 text-[10px] transition hover:bg-panel-2 hover:text-ink"
        >
          {open ? t("Hide tokens") : t("Show tokens")}
          <span className={cx("transition-transform", open && "rotate-180")}>▾</span>
        </button>
      )}
    </section>
  );
}

function Row({ x, busy, onClaim }: { x: CreatorFeeRow; busy: boolean; onClaim?: () => void }) {
  const t = useT();
  const money = useMoney();
  const note = !x.mine
    ? // launched here, but the payout went to somebody else: the creator chose so, or a community took it over
      t("Paid to {w}", { w: shortAddr(x.creator_fee_recipient) })
    : x.vault
      ? t("Goes to a quantum vault")
      : x.auto
        ? t("Paid as it trades")
        : null;
  return (
    <div className={cx(rowGrid, "relative border-t border-line py-3 transition-colors hover:bg-panel-2", !x.mine && "opacity-60")}>
      <Link to={`/token/${x.address}/fees`} aria-label={x.name} className="absolute inset-0" />
      <span className="flex min-w-0 items-center gap-x-2.5">
        <TokenImage src={x.image} address={x.address} size={28} rounded="rounded-[8px]" />
        <span className="min-w-0">
          <span className="block truncate text-[13.5px] font-semibold">
            <span translate="no">{cleanSymbol(x.symbol)}</span> <span className="text-[12px] font-normal text-muted">{x.name}</span>
          </span>
          {note && <span className="block truncate text-[11.5px] text-muted">{note}</span>}
        </span>
      </span>
      <span className="num hidden text-[12px] text-muted sm:block">{fmtNum(x.creator_fee_bps / 100)}%</span>
      <span className={cx("num text-right text-[13px] font-medium", waits(x) ? "text-ink" : "text-muted")}>
        {x.mine && !x.auto ? fmtCoin(x.unclaimed_native, x.quote_symbol) : "—"}
        {waits(x) && <span className="block text-[11px] font-normal text-muted">{money(x.unclaimed)}</span>}
      </span>
      <span className="num hidden text-right text-[12.5px] text-muted sm:block">{x.mine ? fmtCoin(x.claimed_native, x.quote_symbol) : "—"}</span>
      <span className="col-span-2 flex justify-end sm:col-span-1">
        {onClaim && (
          <Button size="sm" variant="outline" className="relative z-[1]" disabled={busy} onClick={onClaim}>
            {t("Claim")}
          </Button>
        )}
      </span>
    </div>
  );
}
