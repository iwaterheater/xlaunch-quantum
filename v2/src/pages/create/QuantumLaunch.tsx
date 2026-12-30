import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { unlockQuantum } from "@/components/quantum";
import { cx, Modal } from "@/components/ui";
import { requestConnect } from "@/components/wallet";
import { VAULT_FACTORY } from "@/config/quantum";
import type { LaunchKind } from "@/lib/chain/launch";
import { shortAddr } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { useWalletKeys } from "@/lib/pq/keys";
import { useQuantumKey } from "@/lib/pq/keystore";
import { proveVault, VaultError, type Vault } from "@/lib/pq/vault";
import { LinkKey, MakeKey, RestoreKey } from "../quantum/KeyDialogs";

// Quantum Launch: the creator's own key signs the launch next to ours, and the creator's fees go to that key's vault from
// the first trade. The vault's address is part of the text both keys sign, so the token's page can show it as proven.
//
// Turning it on walks through whatever is missing (a key with its backup, the link to the wallet), and then has the key
// prove that it opens the vault. Only after that is the address used.

/** What is still missing before the key can prove anything. */
type Need = "connect" | "wait" | "make" | "restore" | "link" | null;
type Dialog = "make" | "restore" | "link";

export interface QuantumLaunch {
  offered: boolean;
  /** The vault, while the switch is on and everything about it holds. */
  vault: Vault | undefined;
  need: Need;
  busy: boolean;
  error: string;
  toggle: (on: boolean) => void;
  /** The dialogs. They hold forms of their own, so they must not be rendered inside the launch form: a submit in them
   *  would reach it. */
  dialogs: ReactNode;
}

export function useQuantumLaunch(address: string | undefined, kind: LaunchKind): QuantumLaunch {
  const t = useT();
  const { key } = useQuantumKey(address);
  const { data: keys } = useWalletKeys(address);
  const named = keys?.key ?? null;
  const [want, setWant] = useState(false);
  const [vault, setVault] = useState<Vault>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  // a key named by the wallet comes first: another one here would sign as a stranger
  const need: Need = !address ? "connect" : !keys ? "wait" : named ? (key?.fingerprint === named.fingerprint ? null : "restore") : key ? "link" : "make";
  const offered = !!VAULT_FACTORY && kind === "v3";

  // another wallet starts over
  const wallet = useRef(address);
  wallet.current = address;
  useEffect(() => {
    setWant(false);
    setVault(undefined);
    setError("");
    setDialog(null);
  }, [address]);

  const prove = useCallback(
    async (w: string) => {
      setBusy(true);
      try {
        const v = (await unlockQuantum(w)) ? await proveVault(w) : undefined;
        if (wallet.current === w) setVault(v);
      } catch (e) {
        if (wallet.current !== w) return;
        setError(
          e instanceof VaultError
            ? e.what === "moved"
              ? t("The vault of this key was handed to another key, or is about to be. Launch without it.")
              : t("Your key could not prove that it opens its vault, so nothing will be sent there. Launch without it.")
            : t("X Layer can't be reached right now."),
        );
      } finally {
        setBusy(false);
        setWant(false);
      }
    },
    [t],
  );
  // one step after another, until nothing is missing
  useEffect(() => {
    if (!want || dialog || busy || need === "wait") return;
    if (need === "connect") {
      setWant(false);
      requestConnect();
    } else if (need) setDialog(need);
    else if (address) void prove(address);
  }, [want, dialog, busy, need, address, prove]);

  const cancel = useCallback(() => {
    setDialog(null);
    setWant(false);
  }, []);
  // a moment later: what the dialog just changed has to have arrived here, or it would be asked for again
  const next = () => void setTimeout(() => setDialog(null), 50);
  return {
    offered,
    vault: offered && !need && vault && vault.key === key?.fingerprint ? vault : undefined,
    need,
    busy: busy || want,
    error,
    toggle: (on) => {
      setError("");
      setVault(undefined);
      setWant(on);
    },
    dialogs: address ? (
      <Modal open={!!dialog} onClose={cancel} title={dialog === "restore" ? t("Restore from a file") : dialog === "link" ? t("Link it to my wallet") : t("Make a quantum key")} width={420}>
        {dialog === "make" && <MakeKey wallet={address} old={null} onClose={next} />}
        {dialog === "restore" && <RestoreKey wallet={address} named={named} onClose={next} />}
        {dialog === "link" && <LinkKey wallet={address} onClose={next} />}
      </Modal>
    ) : null,
  };
}

const Row = ({ children, warn }: { children: ReactNode; warn?: boolean }) => (
  <span className="flex gap-2.5">
    <i className={cx("mt-[7px] size-1.5 shrink-0 rounded-[1.5px]", warn ? "bg-warn" : "bg-accent")} />
    <span className="min-w-0">{children}</span>
  </span>
);

export function QuantumLaunchCard({ q }: { q: QuantumLaunch }) {
  const t = useT();
  const on = !!q.vault;
  return (
    <label className={cx("flex cursor-pointer items-start gap-3 rounded-[14px] border px-3.5 py-3 transition", on ? "border-accent/60 bg-accent-soft" : "border-line hover:border-line-2")}>
      <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-accent" checked={on || q.busy} disabled={q.busy} onChange={(e) => q.toggle(e.target.checked)} />
      <span className="min-w-0 flex-1 text-[13px] leading-relaxed text-muted">
        <b className="block text-[14px] font-semibold text-ink">Quantum Launch</b>
        {t("Your own quantum key signs the launch next to ours, and your trading fees go to your vault from the first trade. Only that key can take them out: whoever steals your wallet can't.")}
        {q.vault ? (
          <span className="mt-2.5 block space-y-1.5 border-t border-accent/25 pt-2.5">
            <Row>
              {t("Fees go to your vault")} <span className="num text-[12px] text-ink">{shortAddr(q.vault.address, 8, 6)}</span>. {t("Your key has just proved that it opens it.")}
            </Row>
            <Row warn>{t("Lose the key and its backup file, and these fees are lost too, unless you set a guardian on the Quantum page.")}</Row>
            <Row warn>{t("Until they are collected, fees wait in the pool, and the owner of our contracts could still point them elsewhere. What has reached the vault is out of our reach. No outside firm has audited it yet.")}</Row>
          </span>
        ) : q.busy ? (
          <span className="mt-1.5 block text-ink">{t("Checking that your key opens the vault…")}</span>
        ) : q.need === "make" ? (
          <span className="mt-1.5 block text-ink">{t("First you make the key, right here: a password, a backup file and one free signature in your wallet.")}</span>
        ) : q.need === "restore" ? (
          <span className="mt-1.5 block text-ink">{t("Your wallet's quantum key isn't in this browser. You will need its backup file.")}</span>
        ) : null}
        {q.error && (
          <span role="alert" className="mt-1.5 block text-down">
            {q.error}
          </span>
        )}
      </span>
    </label>
  );
}
