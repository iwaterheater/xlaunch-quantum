import { Link } from "react-router";
import { encodeFunctionData, type Hex } from "viem";
import { Button } from "@/components/ui";
import { TxLine, useTxAction } from "@/components/tx";
import { requestConnect } from "@/components/wallet";
import { NETWORK } from "@/config/network";
import { useMoney } from "@/lib/api";
import { lockerAbi } from "@/lib/chain/abis";
import { useT } from "@/lib/i18n";
import { tokenQuote } from "@/lib/quote";
import type { FeeClaims } from "@/lib/types";
import { num } from "./lib";
import type { TokenFull } from "./types";

// Creator fees of a V3 coin: its pool keeps the 1% trading fee until somebody calls the locker's collect(positionId).
// That one call pays the creator's share to the fee wallet in the pair's token (native OKB on the OKB pair), burns the
// same share of the fees taken in the coin and sends the rest to the platform. Anybody may call it and the money only
// ever goes to the fee wallet, so the button is shown to that wallet, and to the creator when the fees go to the vault of
// their quantum key. A dividend coin pays its creator inside every
// trade: nothing waits and there is nothing to claim.

export function ClaimFees({ tk, fees }: { tk: TokenFull; fees: FeeClaims | undefined }) {
  const t = useT();
  const money = useMoney();
  const { address, wrongNetwork, busy, status, run } = useTxAction();
  const recipient = tk.creator_fee_recipient;
  const pair = tokenQuote(tk);
  const waiting = fees?.unclaimed_native ?? 0;
  const amount = `${num(waiting)} ${pair.symbol}`;

  if (tk.kind === "tax" || !recipient) return null;
  if (!address)
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-dashed border-line-2 px-4 py-3 text-[13px] text-muted">
        <span>{t("The fee wallet can claim here.")}</span>
        <Button size="sm" variant="outline" onClick={requestConnect}>
          {t("Connect wallet")}
        </Button>
      </div>
    );
  const vault = !!tk.vault && recipient === tk.vault && address === tk.creator;
  if (address !== recipient && !vault) return null;

  const claim = () =>
    run({
      title: t("Claiming fees"),
      tx: { to: tk.locker, data: encodeFunctionData({ abi: lockerAbi, functionName: "collect", args: [BigInt(tk.position_id)] }) },
      done: vault ? t("Claimed about {a} into your vault.", { a: `${amount} (${money(fees?.unclaimed ?? 0)})` }) : t("Claimed about {a} to your wallet.", { a: `${amount} (${money(fees?.unclaimed ?? 0)})` }),
    });

  return (
    <div className="panel frame p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="label">{t("Your unclaimed fees")}</div>
          <div className="display num mt-1 text-[26px] leading-none">{money(fees?.unclaimed ?? 0)}</div>
          <div className="num mt-1 text-[12px] text-muted">{amount}</div>
          {vault && (
            <Link to="/quantum#vault" className="mt-1 block text-[12px] text-accent hover:underline">
              {t("They go to your quantum vault")} →
            </Link>
          )}
        </div>
        <Button onClick={claim} disabled={busy || (!wrongNetwork && !(waiting > 0))}>
          {busy ? t("Claiming…") : wrongNetwork ? t("Switch to {chain}", { chain: NETWORK.name }) : waiting > 0 ? t("Claim {a}", { a: amount }) : t("Nothing to claim")}
        </Button>
      </div>
      <TxLine status={status} />
    </div>
  );
}

/** The collect call for several coins held by one locker. */
export const collectManyData = (positionIds: string[]): Hex => encodeFunctionData({ abi: lockerAbi, functionName: "collectMany", args: [positionIds.map(BigInt)] });
