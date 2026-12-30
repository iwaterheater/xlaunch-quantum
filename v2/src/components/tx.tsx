import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import type { Hex, TransactionReceipt } from "viem";
import { explorerUrl } from "@/config/network";
import { classifyTxError, shortError, txErrorMessage } from "@/lib/chain/errors";
import { ensureAllowance, sendTx, switchNetwork, useWallet, waitTx, type Tx } from "@/lib/chain/wallet";
import { useT } from "@/lib/i18n";
import { toast } from "./toast";
import { cx } from "./ui";
import { requestConnect } from "./wallet";

// One transaction behind a button: claims, payout changes, unwrapping, the vault. It asks the wallet, follows the
// transaction to its block, and says what happened both next to the button and in a toast. (Trades and launches have
// flows of their own.)

export interface TxStatus {
  tone: "wait" | "ok" | "error";
  text: string;
  hash?: string;
}

export interface TxJob {
  /** What is being done, for the toast: "Claiming fees". */
  title: string;
  /** The transaction, or how to make it once the approval is in. */
  tx: Tx | (() => Tx | Promise<Tx>);
  approve?: { token: string; spender: string; amount: bigint; symbol: string };
  /** What to say once it is in a block. */
  done: string | ((r: TransactionReceipt) => string);
  onDone?: (r: TransactionReceipt) => void;
}

export function useTxAction() {
  const t = useT();
  const qc = useQueryClient();
  const { address, wrongNetwork } = useWallet();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<TxStatus | null>(null);
  const running = useRef(false);

  const run = useCallback(
    async (job: TxJob): Promise<boolean> => {
      if (!address) {
        requestConnect();
        return false;
      }
      if (wrongNetwork) {
        await switchNetwork().catch(() => {});
        return false;
      }
      if (running.current) return false;
      running.current = true;
      setBusy(true);
      const id = `tx-${Date.now()}`;
      let hash: Hex | undefined;
      const link = (h?: string) => ({ href: h ? explorerUrl.tx(h) : undefined, hrefLabel: t("View on explorer ↗") });
      const say = (text: string, h?: string) => {
        setStatus({ tone: "wait", text, hash: h });
        toast({ id, title: job.title, body: text, tone: "pending", ...link(h) });
      };
      try {
        say(t("Preparing…"));
        const a = job.approve;
        const approved =
          !!a &&
          (await ensureAllowance(
            { token: a.token, spender: a.spender, owner: address, amount: a.amount },
            () => say(t("First, allow it to take your {s}: confirm in your wallet…", { s: a.symbol })),
            (h) => say(t("Waiting for the approval…"), h),
          ));
        const tx = typeof job.tx === "function" ? await job.tx() : job.tx;
        say(t("Confirm in your wallet…"));
        hash = await sendTx(tx, { patient: approved });
        say(t("Waiting for confirmation…"), hash);
        const receipt = await waitTx(hash);
        const text = typeof job.done === "function" ? job.done(receipt) : job.done;
        setStatus({ tone: "ok", text, hash });
        toast({ id, title: job.title, body: text, tone: "ok", ...link(hash) });
        job.onDone?.(receipt);
        qc.invalidateQueries();
        setTimeout(() => qc.invalidateQueries(), 4_000);
        return true;
      } catch (e) {
        const kind = classifyTxError(e);
        const text = txErrorMessage(t, kind, shortError(e, t("Transaction failed")));
        setStatus({ tone: "error", text, hash });
        toast({ id, title: kind === "cancelled" ? t("Cancelled") : t("Didn't go through"), body: text, tone: kind === "cancelled" ? "info" : "error", ...link(hash) });
        return false;
      } finally {
        running.current = false;
        setBusy(false);
      }
    },
    [address, wrongNetwork, t, qc],
  );

  return { address, wrongNetwork, busy, status, setStatus, run };
}

/** The line under a button that says how its transaction is doing. */
export function TxLine({ status, className }: { status: TxStatus | null; className?: string }) {
  const t = useT();
  if (!status) return null;
  return (
    <p role="status" className={cx("text-[12.5px] leading-snug", status.tone === "error" ? "text-down" : status.tone === "ok" ? "text-up" : "text-muted", className ?? "mt-3")}>
      {status.text}
      {status.hash && (
        <a href={explorerUrl.tx(status.hash)} target="_blank" rel="noreferrer" className="ml-1.5 underline underline-offset-2">
          {t("View")}
        </a>
      )}
    </p>
  );
}
