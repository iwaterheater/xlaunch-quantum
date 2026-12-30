import { useRef, useState, type FormEvent, type ReactNode } from "react";
import type { Hex } from "viem";
import { pwCls, SignatureStrip, unlockQuantum } from "@/components/quantum";
import { toast } from "@/components/toast";
import { Button, cx } from "@/components/ui";
import { VAULT_FACTORY } from "@/config/quantum";
import { useSignAction } from "@/lib/chain/wallet";
import { shortAddr, shortDate } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { bindKey, releaseKey, useSetWalletKeys, type WalletKey } from "@/lib/pq/keys";
import { downloadKey, isUnlocked, makeKey, openFile, pairOf, readKeyFile, removeKey, saveKey, storedKey, WrongPasswordError, type StoredKey } from "@/lib/pq/keystore";
import type { KeyPair } from "@/lib/pq/mldsa";
import { textPrint } from "../create/PermitCard";
import { errMessage, isRejected } from "@/lib/session";

// What happens to a quantum key: made, saved, linked to a wallet, brought back from its file, let go.

export const MIN_PASSWORD = 10;

/** A key's picture: always the same for the same key. */
export function KeyPrint({ fingerprint, className, rows = 8 }: { fingerprint: Hex | null; className?: string; rows?: number }) {
  return <SignatureStrip bytes={fingerprint ? textPrint(fingerprint) : null} rows={rows} className={className} />;
}

function Steps({ at, of }: { at: number; of: number }) {
  return (
    <div className="mb-4 flex gap-1.5" aria-hidden>
      {Array.from({ length: of }, (_, i) => (
        <i key={i} className={cx("h-1 flex-1 rounded-full transition-colors", i <= at ? "bg-accent" : "bg-line-2")} />
      ))}
    </div>
  );
}
const Text = ({ children }: { children: ReactNode }) => <p className="text-[13.5px] leading-relaxed text-muted">{children}</p>;
/** What went wrong; `calm` when nothing did and the person only changed their mind. */
const Bad = ({ children, calm }: { children: ReactNode; calm?: boolean }) =>
  children ? (
    <p role="alert" className={cx("text-[12.5px] leading-snug", calm ? "text-center text-muted" : "text-down")}>
      {children}
    </p>
  ) : null;

/** The two signatures that link a key to a wallet; true once the server has them. */
function useLink(wallet: string) {
  const t = useT();
  const sign = useSignAction();
  const put = useSetWalletKeys();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [calm, setCalm] = useState(false);
  async function link(next: KeyPair, old?: KeyPair): Promise<boolean> {
    setBusy(true);
    setError("");
    try {
      put(await bindKey(wallet, sign, next, old));
      return true;
    } catch (e) {
      setCalm(isRejected(e));
      setError(isRejected(e) ? t("You cancelled in your wallet. The key is still here: link it whenever you like.") : errMessage(e, t));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { link, busy, note: <Bad calm={calm}>{error}</Bad> };
}

/** Makes a key in three steps: a password, the backup file, the link to the wallet. With `old`, the new key takes the
 *  old one's place, and the old one signs for it. */
export function MakeKey({ wallet, old, onClose }: { wallet: string; old: WalletKey | null; onClose: () => void }) {
  const t = useT();
  const [made, setMade] = useState<{ stored: StoredKey; pair: KeyPair; seed: Uint8Array } | null>(null);
  const [kept, setKept] = useState(false);
  const [p1, setP1] = useState("");
  const [p2, setP2] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [sure, setSure] = useState(false);
  const { link, busy: linking, note } = useLink(wallet);
  const short = [...p1].length < MIN_PASSWORD;

  async function create(e: FormEvent) {
    e.preventDefault();
    if (short || p1 !== p2 || busy) return;
    setBusy(true);
    try {
      setMade(await makeKey(wallet, p1));
      setP1("");
      setP2("");
    } catch (err) {
      toast({ title: t("The key couldn't be made"), body: errMessage(err, t), tone: "error" });
    } finally {
      setBusy(false);
    }
  }
  function save() {
    if (!made) return;
    downloadKey(made.stored);
    setSaved(true);
    // The first key of this wallet stays here from now on, even if the link is put off. A replacement waits for the
    // old key's word: until then the browser keeps the old one.
    if (!old && !kept) {
      try {
        saveKey(wallet, made.stored, { pair: { publicKey: made.pair.publicKey, secretKey: made.pair.secretKey.slice() }, seed: made.seed.slice() });
        setKept(true);
      } catch {
        toast({ title: t("This browser can't keep the key"), body: t("Its storage is switched off. The backup file still works in another browser."), tone: "error" });
      }
    }
  }
  async function finish() {
    if (!made) return;
    let before: KeyPair | undefined;
    if (old) {
      if (!(await unlockQuantum(wallet))) return;
      before = pairOf(wallet);
    }
    if (!(await link(made.pair, before))) return;
    if (old) saveKey(wallet, made.stored, made);
    toast({ title: old ? t("Your new key is in place") : t("Your key is linked"), body: shortAddr(made.stored.fingerprint), tone: "ok" });
    onClose();
  }

  if (!made)
    return (
      <form onSubmit={create} className="space-y-3.5">
        <Steps at={0} of={3} />
        <Text>{t("Pick a password for the key. It encrypts the key in this browser and in your backup file. We never see it and can't reset it.")}</Text>
        <input type="password" autoFocus autoComplete="new-password" className={pwCls} value={p1} onChange={(e) => setP1(e.target.value)} placeholder={t("New password")} aria-label={t("New password")} />
        <input type="password" autoComplete="new-password" className={pwCls} value={p2} onChange={(e) => setP2(e.target.value)} placeholder={t("The same password again")} aria-label={t("The same password again")} />
        <p className={cx("text-[12.5px]", (p1 && short) || (p2 && p1 !== p2) ? "text-warn" : "text-subtle")}>
          {p2 && p1 !== p2 && !short ? t("The two don't match yet.") : t("At least {n} characters. A few unrelated words work well.", { n: MIN_PASSWORD })}
        </p>
        <Button type="submit" className="w-full" disabled={short || p1 !== p2 || busy}>
          {busy ? t("Making the key…") : t("Make the key")}
        </Button>
      </form>
    );

  return (
    <div className="space-y-3.5">
      <Steps at={sure ? 2 : 1} of={3} />
      <div className="rounded-[12px] border border-line bg-bg/50 p-3">
        <KeyPrint fingerprint={made.stored.fingerprint} rows={6} className="h-12" />
        <div className="num mt-2 text-[11px] break-all text-muted">{made.stored.fingerprint}</div>
      </div>
      <Text>{t("Save the backup file now and keep it somewhere else than this computer. If this browser forgets the key, the file and the password bring it back. Nothing else does.")}</Text>
      <Button variant={saved ? "outline" : "primary"} className="w-full" onClick={save}>
        {saved ? t("Save the file again") : t("Save the backup file")}
      </Button>
      <label className={cx("flex cursor-pointer items-start gap-2.5 text-[13px] leading-snug transition", saved ? "text-ink" : "pointer-events-none text-subtle opacity-60")}>
        <input type="checkbox" disabled={!saved} checked={sure} onChange={(e) => setSure(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-accent" />
        {t("The file is saved, and I will remember the password.")}
      </label>
      {old && VAULT_FACTORY && <p className="rounded-[10px] border border-warn/40 bg-warn/5 px-3 py-2 text-[12.5px] leading-snug text-warn">{t("Your vault stays with the old key. Keep the old backup file until the vault is empty.")}</p>}
      <Button className="w-full" disabled={!sure || linking} onClick={finish}>
        {linking ? t("Sign in your wallet…") : old ? t("Put it in the old one's place") : t("Link it to my wallet")}
      </Button>
      <p className="text-center text-[12px] text-subtle">{t("One signature in your wallet. It's free and sends no transaction.")}</p>
      {note}
    </div>
  );
}

/** Links a key that is already in this browser. */
export function LinkKey({ wallet, onClose }: { wallet: string; onClose: () => void }) {
  const t = useT();
  const { link, busy, note } = useLink(wallet);
  return (
    <div className="space-y-3.5">
      <Text>{t("Your wallet and your key sign the same short text, which names both. From then on your launches are expected to carry the key's signature, and your profile changes only with it.")}</Text>
      <Button
        className="w-full"
        disabled={busy}
        onClick={async () => {
          if (!(await unlockQuantum(wallet))) return;
          if (await link(pairOf(wallet))) {
            toast({ title: t("Your key is linked"), tone: "ok" });
            onClose();
          }
        }}
      >
        {busy ? t("Sign in your wallet…") : t("Link it to my wallet")}
      </Button>
      <p className="text-center text-[12px] text-subtle">{t("One signature in your wallet. It's free and sends no transaction.")}</p>
      {note}
    </div>
  );
}

/** Brings a key back from its backup file. */
export function RestoreKey({ wallet, named, onClose }: { wallet: string; named: WalletKey | null; onClose: () => void }) {
  const t = useT();
  const [file, setFile] = useState<StoredKey | null>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  async function pick(f: File | undefined) {
    if (!f) return;
    setError("");
    setFile(null);
    try {
      if (f.size > 20_000) throw new Error("too big");
      const k = readKeyFile(await f.text());
      if (named && k.fingerprint !== named.fingerprint) return setError(t("This file holds another key ({a}) than the one your wallet named ({b}).", { a: shortAddr(k.fingerprint), b: shortAddr(named.fingerprint) }));
      setFile(k);
    } catch {
      setError(t("This is not a quantum key's backup file."));
    }
  }
  return (
    <form
      className="space-y-3.5"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!file || !password || busy) return;
        setBusy(true);
        setError("");
        try {
          const opened = await openFile(file, password);
          saveKey(wallet, { ...file, wallet: wallet.toLowerCase() }, opened);
          toast({ title: t("Your key is back"), body: shortAddr(file.fingerprint), tone: "ok" });
          onClose();
        } catch (err) {
          setError(err instanceof WrongPasswordError ? t("That is not the password of this key.") : errMessage(err, t));
        } finally {
          setBusy(false);
        }
      }}
    >
      <button
        type="button"
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void pick(e.dataTransfer.files[0]);
        }}
        className={cx("block w-full rounded-[14px] border border-dashed px-4 py-6 text-center text-[13.5px] transition", over || file ? "border-accent bg-accent-soft text-ink" : "border-line-2 text-muted hover:border-accent/60 hover:text-ink")}
      >
        {file ? (
          <>
            <KeyPrint fingerprint={file.fingerprint} rows={6} className="mx-auto h-10 max-w-[260px]" />
            <span className="num mt-2 block text-[11.5px] text-muted">
              {shortAddr(file.fingerprint, 8, 6)} · {t("made {date}", { date: shortDate(file.createdAt) })}
            </span>
          </>
        ) : (
          t("Drop your backup file here, or choose it")
        )}
      </button>
      <input
        ref={input}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => {
          void pick(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {file && <input type="password" autoFocus autoComplete="current-password" className={pwCls} value={password} onChange={(e) => setPassword(e.target.value)} placeholder={t("The key's password")} aria-label={t("The key's password")} />}
      <Bad>{error}</Bad>
      <Button type="submit" className="w-full" disabled={!file || !password || busy}>
        {busy ? t("Opening…") : t("Bring the key back")}
      </Button>
      <p className="text-center text-[12px] text-subtle">{t("The file is read in this browser and goes nowhere.")}</p>
    </form>
  );
}

/** Lets the wallet's key go. */
export function ReleaseKey({ wallet, named, onClose }: { wallet: string; named: WalletKey; onClose: () => void }) {
  const t = useT();
  const sign = useSignAction();
  const put = useSetWalletKeys();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const here = storedKey(wallet)?.fingerprint === named.fingerprint;
  async function go() {
    setError("");
    // the key at hand: it signs too, and the link ends at once
    if (here && !isUnlocked(wallet) && !(await unlockQuantum(wallet))) return;
    setBusy(true);
    try {
      const k = await releaseKey(wallet, sign, named);
      put(k);
      toast({ title: k.key ? t("Your key goes on {date}", { date: shortDate(k.key.release_at ?? 0) }) : t("The key is unlinked"), tone: "ok" });
      onClose();
    } catch (e) {
      setError(errMessage(e, t));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3.5">
      <Text>
        {here
          ? t("The key is here and signs too, so the link ends at once. Launches it signed stay signed. The key itself stays in this browser and in your backup file.")
          : t("Without the key your wallet can only ask. The link ends in 7 days: long enough for the key's owner to refuse, should someone else be asking.")}
      </Text>
      {VAULT_FACTORY && !here && <p className="rounded-[10px] border border-warn/40 bg-warn/5 px-3 py-2 text-[12.5px] leading-snug text-warn">{t("This doesn't open the vault of a lost key. Only its guardian can hand it to a new one.")}</p>}
      <Button variant="danger" className="w-full" disabled={busy} onClick={go}>
        {busy ? t("Sign in your wallet…") : here ? t("Unlink the key") : t("Ask to let it go")}
      </Button>
      <Bad>{error}</Bad>
    </div>
  );
}

/** Removes the key from this browser only. */
export function ForgetKey({ wallet, onClose }: { wallet: string; onClose: () => void }) {
  const t = useT();
  const k = storedKey(wallet);
  const [saved, setSaved] = useState(false);
  return (
    <div className="space-y-3.5">
      <Text>{t("The key disappears from this browser. Only your backup file and its password can bring it back, so check that you have both.")}</Text>
      <Button
        variant="outline"
        className="w-full"
        onClick={() => {
          if (k) downloadKey(k);
          setSaved(true);
        }}
      >
        {saved ? t("Save the file again") : t("Save the backup file")}
      </Button>
      <Button
        variant="danger"
        className="w-full"
        onClick={() => {
          removeKey(wallet);
          onClose();
        }}
      >
        {t("Remove it from this browser")}
      </Button>
    </div>
  );
}
