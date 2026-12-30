import { encodeFunctionData, parseAbi } from "viem";
import { TxLine, useTxAction } from "@/components/tx";
import { cx } from "@/components/ui";
import { CONTRACTS } from "@/config/contracts";
import { fromUnits } from "@/lib/chain/units";
import { useErc20Balance } from "@/lib/chain/wallet";
import { fmtCoin } from "@/lib/format";
import { useT } from "@/lib/i18n";

const wokbAbi = parseAbi(["function withdraw(uint256 amount)"]);

/** The wallet's wrapped OKB, with a button that turns it into plain OKB one to one. Dividends of coins on the OKB pair
 *  and the change of a curve's last buy arrive wrapped. Shows nothing while there is none. */
export function UnwrapOkb({ className }: { className?: string }) {
  const t = useT();
  const { address, busy, status, run } = useTxAction();
  const { data: bal } = useErc20Balance(address ? CONTRACTS.wokb : undefined, address, 15_000);
  const has = bal ?? 0n;
  if (has < 10n ** 12n && !status) return null;
  const amount = fromUnits(has);
  const unwrap = () =>
    run({
      title: t("Unwrapping OKB"),
      tx: { to: CONTRACTS.wokb, data: encodeFunctionData({ abi: wokbAbi, functionName: "withdraw", args: [has] }) },
      done: t("{a} is in your wallet.", { a: fmtCoin(amount, "OKB") }),
    });
  return (
    <div className={cx("rounded-[10px] border border-line bg-panel-2 px-3 py-2.5", className)}>
      <div className="flex items-center justify-between gap-3 text-[12.5px]">
        <span className="min-w-0 text-muted">
          {t("In your wallet")}: <b className="num font-medium text-ink">{fmtCoin(amount, "WOKB")}</b>
        </span>
        <button type="button" disabled={busy || has === 0n} onClick={unwrap} className="shrink-0 font-medium text-accent hover:underline disabled:opacity-40">
          {t("Unwrap to OKB")}
        </button>
      </div>
      <TxLine status={status} className="mt-1.5" />
    </div>
  );
}
