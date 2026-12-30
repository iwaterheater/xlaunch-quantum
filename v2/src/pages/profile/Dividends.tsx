import { encodeFunctionData } from "viem";
import { Link } from "react-router";
import { TxLine, useTxAction } from "@/components/tx";
import { cleanSymbol } from "@/components/token";
import { Button, Skeleton, TokenImage } from "@/components/ui";
import { distributorAbi } from "@/lib/chain/abis";
import { useMoney } from "@/lib/api";
import { fmtCoin } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { isNative, tokenQuote } from "@/lib/quote";
import type { WalletReward } from "@/lib/types";
import { useWalletRewards } from "../token/api";
import { UnwrapOkb } from "../token/Unwrap";

// Dividends a wallet earned by holding dividend tokens: what waits in each token's distributor and what it already
// took. Every token keeps its own, so each is claimed on its own.

/** What dividends of this pair arrive in: the distributor pays the pair's token as it is, so OKB comes wrapped. */
const paidIn = (r: WalletReward) => {
  const q = tokenQuote(r);
  return isNative(q) ? "WOKB" : q.symbol;
};

export function Dividends({ address, owner, empty }: { address: string; owner: boolean; empty: React.ReactNode }) {
  const t = useT();
  const money = useMoney();
  const { data, isLoading, isError } = useWalletRewards(address);
  const { busy, status, run } = useTxAction();
  if (isLoading) return <Skeleton className="h-32" />;
  if (isError && !data) return <p className="py-8 text-center text-[13.5px] text-muted">{t("Couldn't load the dividends. It retries on its own.")}</p>;
  if (!data?.length) return <>{empty}</>;
  const rows = [...data].sort((a, b) => b.claimable - a.claimable || b.received - a.received);
  const waiting = rows.reduce((a, r) => a + r.claimable, 0);
  const received = rows.reduce((a, r) => a + r.received, 0);

  const claim = (r: WalletReward) =>
    run({
      title: t("Claiming dividends"),
      tx: { to: r.distributor, data: encodeFunctionData({ abi: distributorAbi, functionName: "claim" }) },
      done: t("{a} is in your wallet.", { a: fmtCoin(r.claimable_native, paidIn(r)) }),
    });

  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="display num text-[28px] leading-none">{money(waiting)}</span>
        <span className="text-[12.5px] text-muted">
          {t("waiting to be claimed")} · {t("{m} received so far", { m: money(received) })}
        </span>
      </div>
      <TxLine status={status} />
      {owner && <UnwrapOkb className="mt-4" />}
      <div className="mt-4 overflow-hidden rounded-[12px] border border-line">
        {rows.map((r) => (
          <div key={r.token} className="relative flex items-center gap-3 border-t border-line px-4 py-2.5 first:border-t-0 hover:bg-panel-2">
            <Link to={`/token/${r.token}`} aria-label={r.name} className="absolute inset-0" />
            <TokenImage src={r.image} address={r.token} size={28} rounded="rounded-[8px]" />
            <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold">
              <span translate="no">{cleanSymbol(r.symbol)}</span> <span className="text-[12px] font-normal text-muted">{r.name}</span>
            </span>
            <span className="num hidden text-right text-[12px] text-muted sm:block">
              {t("Received")} {fmtCoin(r.received_native, paidIn(r))}
            </span>
            <span className="num min-w-[104px] text-right text-[13px] font-medium">
              {fmtCoin(r.claimable_native, paidIn(r))}
              <span className="block text-[11px] font-normal text-muted">{money(r.claimable)}</span>
            </span>
            {owner && (
              <Button size="sm" variant="outline" className="relative z-[1]" disabled={busy || !(r.claimable_native > 0)} onClick={() => claim(r)}>
                {t("Claim")}
              </Button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
