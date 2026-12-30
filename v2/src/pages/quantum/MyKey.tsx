import { useState, type ReactNode } from "react";
import { ShieldIcon } from "@/components/token";
import { unlockQuantum } from "@/components/quantum";
import { toast } from "@/components/toast";
import { Badge, Button, Copy, cx, Modal, SectionHead, Skeleton } from "@/components/ui";
import { requestConnect } from "@/components/wallet";
import { VAULT_FACTORY } from "@/config/quantum";
import { useAccount } from "@/lib/chain/wallet";
import { shortAddr, shortDate } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { keepKey, useSetWalletKeys, useWalletKeys } from "@/lib/pq/keys";
import { downloadKey, lockKey, useQuantumKey } from "@/lib/pq/keystore";
import { errMessage } from "@/lib/session";
import { ForgetKey, KeyPrint, LinkKey, MakeKey, ReleaseKey, RestoreKey } from "./KeyDialogs";

// The visitor's own quantum key: made and kept in this browser, linked to their wallet.

type Dialog = "make" | "replace" | "restore" | "link" | "release" | "forget";

export function MyKey() {
  const t = useT();
  const uses: [string, string][] = [
    [t("Signs what you launch"), t("A token launched from your wallet without it gets a warning on its page. Whoever steals the wallet can't launch in your name unnoticed.")],
    [t("Guards your profile"), t("Your name, picture and bio change only with its signature.")],
    ...(VAULT_FACTORY ? ([[t("Opens your vault"), t("Tokens in your vault move only with its signature, whatever happens to your wallet.")]] as [string, string][]) : []),
    [t("Stays with you"), t("It is made in this browser out of 32 random bytes and kept encrypted with your password. We never see either of them, so we can't bring them back.")],
  ];
  return (
    <section id="key" className="scroll-mt-24">
      <SectionHead eyebrow={t("My quantum key")} title={t("A key a stolen wallet can't replace.")} sub={t("It is separate from your wallet and made for one thing: to prove that it is really you.")} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
        <KeyCard />
        <ul className="panel divide-y divide-line">
          {uses.map(([title, text]) => (
            <li key={title} className="flex gap-3.5 px-4 py-4 sm:px-5">
              <ShieldIcon className="mt-0.5 size-[18px] shrink-0 text-accent" />
              <div>
                <div className="text-[14.5px] font-semibold text-ink">{title}</div>
                <p className="mt-0.5 text-[13px] leading-relaxed text-muted">{text}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function KeyCard() {
  const t = useT();
  const { address } = useAccount();
  const { key: here, unlocked } = useQuantumKey(address);
  const { data, isError, refetch } = useWalletKeys(address);
  const put = useSetWalletKeys();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [keeping, setKeeping] = useState(false);
  const close = () => setDialog(null);
  const named = data?.key ?? null;
  const match = !!here && here.fingerprint === named?.fingerprint;
  const print = here?.fingerprint ?? named?.fingerprint ?? null;

  let badge: ReactNode = null;
  let title: string;
  let text: string;
  let actions: ReactNode;
  const save = here && (
    <Button variant="outline" onClick={() => downloadKey(here)}>
      {t("Save the backup file")}
    </Button>
  );
  const quiet = (label: string, d: Dialog) => (
    <button type="button" onClick={() => setDialog(d)} className="h-9 px-2 text-[13px] font-medium text-muted hover:text-ink">
      {label}
    </button>
  );

  if (!address) {
    title = t("Connect your wallet");
    text = t("A quantum key is made for a wallet, so we need to know which one is yours.");
    actions = <Button onClick={requestConnect}>{t("Connect wallet")}</Button>;
  } else if (!data) {
    title = isError ? t("Couldn't load your key") : "";
    text = !isError ? "" : here ? t("The server didn't answer. Your key is safe in this browser.") : t("The server didn't answer. Try again in a moment.");
    actions = isError ? <Button onClick={() => refetch()}>{t("Try again")}</Button> : null;
  } else if (!here && !named) {
    title = t("You don't have one yet");
    text = t("It takes a minute: a password, a backup file and one free signature in your wallet.");
    actions = (
      <>
        <Button onClick={() => setDialog("make")}>{t("Make a quantum key")}</Button>
        <Button variant="outline" onClick={() => setDialog("restore")}>
          {t("Restore from a file")}
        </Button>
      </>
    );
  } else if (here && !named) {
    badge = <Badge tone="warn">{t("Not linked")}</Badge>;
    title = t("Your key is here, your wallet doesn't know it yet");
    text = t("Link them with one free signature. Until then the key guards nothing.");
    actions = (
      <>
        <Button onClick={() => setDialog("link")}>{t("Link it to my wallet")}</Button>
        {save}
        {quiet(t("Remove it from this browser"), "forget")}
      </>
    );
  } else if (match) {
    badge = <Badge tone="accent">{t("Linked")}</Badge>;
    title = t("Your key is in place");
    text = named!.handover
      ? t("Linked to your wallet since {date}, with the signature of the key before it.", { date: shortDate(named!.bound_at) })
      : t("Linked to your wallet since {date}.", { date: shortDate(named!.bound_at) });
    actions = (
      <>
        {save}
        <Button variant="outline" onClick={() => (unlocked ? lockKey(address) : void unlockQuantum(address))}>
          {unlocked ? t("Lock it") : t("Open it")}
        </Button>
        {quiet(t("Replace it"), "replace")}
        {quiet(t("Unlink it"), "release")}
        {quiet(t("Remove it from this browser"), "forget")}
      </>
    );
  } else {
    badge = <Badge tone="warn">{t("Not in this browser")}</Badge>;
    title = here ? t("This browser holds another key") : t("Your key isn't in this browser");
    text = here
      ? t("Here is {a}, but your wallet named {b}. Restore the right one from its backup file.", { a: shortAddr(here.fingerprint), b: shortAddr(named!.fingerprint) })
      : t("Your wallet named the key {b} on {date}. Bring it back from its backup file.", { b: shortAddr(named!.fingerprint), date: shortDate(named!.bound_at) });
    actions = (
      <>
        <Button onClick={() => setDialog("restore")}>{t("Restore from a file")}</Button>
        {!named!.release_at && quiet(t("I lost it"), "release")}
        {here && quiet(t("Remove this one"), "forget")}
      </>
    );
  }

  const titles: Record<Dialog, string> = {
    make: t("Make a quantum key"),
    replace: t("Replace your quantum key"),
    restore: t("Restore your quantum key"),
    link: t("Link the key to your wallet"),
    release: t("Unlink your quantum key"),
    forget: t("Remove the key from this browser"),
  };
  return (
    <div className="panel frame flex flex-col overflow-hidden">
      <KeyPrint fingerprint={print} rows={10} className={cx("h-[88px] px-4 pt-4 sm:px-5", !print && "opacity-40")} />
      <div className="flex flex-1 flex-col p-4 sm:p-5">
        {address && !data && !isError ? (
          <div className="space-y-3">
            <Skeleton className="h-7 w-64" />
            <Skeleton className="h-4 w-80" />
            <Skeleton className="h-9 w-48 rounded-full" />
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2.5">
              <h3 className="display text-[22px] sm:text-[24px]">{title}</h3>
              {badge}
            </div>
            <p className="mt-1.5 max-w-[560px] text-[13.5px] leading-relaxed text-muted">{text}</p>
            {print && (
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-muted">
                <Copy text={print} className="text-[12px]">
                  {shortAddr(print, 10, 8)}
                </Copy>
                <span className="num">ML-DSA-65</span>
                {here && (
                  <span className="inline-flex items-center gap-1.5">
                    <i className={cx("size-1.5 rounded-full", unlocked ? "bg-up" : "bg-subtle")} />
                    {unlocked ? t("open in this tab") : t("locked with your password")}
                  </span>
                )}
              </div>
            )}
            {named?.release_at && address && (
              <div className="mt-4 rounded-[14px] border border-down/50 bg-down/[0.07] px-4 py-3">
                <div className="text-[14px] font-semibold text-down">{t("Your wallet asked to let this key go. That happens on {date}", { date: shortDate(named.release_at) })}</div>
                <p className="mt-1 text-[13px] leading-relaxed text-muted">{match ? t("If that wasn't you, someone else has your wallet. Refuse it with the key: your wallet isn't asked.") : t("If that wasn't you, restore the key from its backup file and refuse it.")}</p>
                {match && (
                  <Button
                    size="sm"
                    className="mt-3"
                    disabled={keeping}
                    onClick={async () => {
                      if (!(await unlockQuantum(address))) return;
                      setKeeping(true);
                      try {
                        put(await keepKey(address, named));
                        toast({ title: t("Your key stays"), tone: "ok" });
                      } catch (e) {
                        toast({ title: t("That didn't work"), body: errMessage(e, t), tone: "error" });
                      } finally {
                        setKeeping(false);
                      }
                    }}
                  >
                    {t("Keep my key")}
                  </Button>
                )}
              </div>
            )}
            <div className="mt-auto flex flex-wrap items-center gap-2 pt-5">{actions}</div>
          </>
        )}
      </div>
      {address && data && (
        <Modal open={!!dialog} onClose={close} title={dialog ? titles[dialog] : ""} width={440}>
          {dialog === "make" && <MakeKey wallet={address} old={null} onClose={close} />}
          {dialog === "replace" && named && <MakeKey wallet={address} old={named} onClose={close} />}
          {dialog === "restore" && <RestoreKey wallet={address} named={named} onClose={close} />}
          {dialog === "link" && <LinkKey wallet={address} onClose={close} />}
          {dialog === "release" && named && <ReleaseKey wallet={address} named={named} onClose={close} />}
          {dialog === "forget" && <ForgetKey wallet={address} onClose={close} />}
        </Modal>
      )}
    </div>
  );
}
