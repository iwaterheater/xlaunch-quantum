import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { encode } from "uqr";
import { explorerUrl, NETWORK } from "@/config/network";
import { useProfile } from "@/lib/api";
import { classifyTxError, shortError } from "@/lib/chain/errors";
import { fromUnits } from "@/lib/chain/units";
import { connectWallet, disconnectWallet, SUGGESTED_WALLETS, switchNetwork, useNativeBalance, useWallet, walletOptions, type WalletOption } from "@/lib/chain/wallet";
import { fmtOkb, shortAddr } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { LogoMark } from "./brand/Mark";
import { Avatar, Button, Copy, cx, Modal } from "./ui";

// Connecting a wallet: every one this browser has (each announces itself), WalletConnect with a QR code of our own, and
// where to get one when there is none. On a phone the suggestions open this page inside the wallet's own browser.

let openConnect: (() => void) | undefined;
/** Opens the connect dialog from anywhere (a trade button, a signed action). */
export const requestConnect = () => openConnect?.();

const onPhone = () => /android|iphone|ipad|ipod/i.test(navigator.userAgent);

export function ConnectDialog() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const { isConnected, status } = useWallet();
  const [wallets, setWallets] = useState<WalletOption[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [uri, setUri] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const attempt = useRef(0);
  useEffect(() => {
    openConnect = () => setOpen(true);
    return () => {
      openConnect = undefined;
    };
  }, []);
  useEffect(() => {
    if (isConnected) setOpen(false);
  }, [isConnected]);
  useEffect(() => {
    if (!open) {
      // a request left behind in a wallet must not put its error into the next opening
      attempt.current++;
      setBusy(null);
      setUri(null);
      setError(null);
      return;
    }
    // Extensions announce themselves a moment after the page starts: look again while the dialog is open.
    const look = () => setWallets(walletOptions());
    look();
    const timer = setInterval(look, 800);
    return () => clearInterval(timer);
  }, [open]);

  const pick = async (w: WalletOption) => {
    const mine = ++attempt.current;
    setBusy(w.id);
    setError(null);
    setUri(null);
    try {
      await connectWallet(w, (u) => mine === attempt.current && setUri(u));
    } catch (e) {
      if (mine !== attempt.current) return;
      setUri(null);
      setError(classifyTxError(e) === "cancelled" ? t("You cancelled in your wallet.") : shortError(e, t("Something went wrong")));
    } finally {
      if (mine === attempt.current) setBusy(null);
    }
  };
  const back = () => {
    attempt.current++;
    setUri(null);
    setBusy(null);
  };

  const phone = onPhone();
  const local = wallets.filter((w) => !w.remote);
  const have = new Set(local.map((w) => w.id));
  const suggest = SUGGESTED_WALLETS.filter((w) => !have.has(w.id));
  const row = "group flex h-14 items-center gap-3 rounded-[12px] border border-line bg-panel-2 px-4 text-left transition hover:border-accent disabled:opacity-60";

  return (
    <Modal open={open} onClose={() => setOpen(false)} title={t("Connect a wallet")} width={400}>
      {uri ? (
        <QrStep uri={uri} onBack={back} phone={phone} />
      ) : (
        <>
          <p className="mb-4 text-[13px] text-muted">{t("Your keys stay in your wallet. Pick one to sign in on {network}.", { network: NETWORK.name })}</p>
          <div className="flex flex-col gap-2">
            {wallets.map((w) => (
              <button key={w.id} disabled={!!busy || status === "connecting"} onClick={() => pick(w)} className={row}>
                {w.icon ? (
                  <img src={w.icon} alt="" className="size-7 rounded-md" />
                ) : w.remote ? (
                  <WalletConnectIcon />
                ) : (
                  <span className="grid size-7 place-items-center rounded-md border border-line-2 font-mono text-[11px] text-muted">{w.name.slice(0, 2)}</span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{w.id === "injected" ? t("Browser wallet") : w.name}</span>
                  {w.remote && <span className="block truncate text-[11.5px] text-muted">{phone ? t("Pick an app on this phone") : t("Scan a code with a wallet on your phone")}</span>}
                </span>
                <span className="text-[12.5px] text-subtle group-hover:text-accent">{busy === w.id ? t("Waiting…") : "→"}</span>
              </button>
            ))}
            {!!suggest.length && (
              <div className="mt-2 text-[12px] text-muted">
                {phone ? t("Open this page in a wallet's own browser:") : local.length ? t("Or get another wallet:") : t("No wallet in this browser yet. Get one, then reload the page:")}
              </div>
            )}
            <div className="grid grid-cols-3 gap-2">
              {suggest.map((w) => (
                <a
                  key={w.id}
                  href={phone ? w.open(location.href) : w.url}
                  target={phone ? undefined : "_blank"}
                  rel="noreferrer"
                  className="flex flex-col items-center gap-2 rounded-[12px] border border-line px-2 py-3 text-center text-[12px] transition hover:border-accent"
                >
                  <img src={w.icon} alt="" className="size-7 rounded-md" />
                  <span className="w-full truncate">{w.name}</span>
                </a>
              ))}
            </div>
          </div>
          {error && <p className="mt-3 text-[12.5px] text-down">{error}</p>}
          <p className="mt-5 text-[11.5px] leading-relaxed text-subtle">
            {t("By connecting you agree to the")}{" "}
            <Link to="/terms" className="underline underline-offset-2" onClick={() => setOpen(false)}>
              {t("Terms")}
            </Link>{" "}
            {t("and")}{" "}
            <Link to="/privacy" className="underline underline-offset-2" onClick={() => setOpen(false)}>
              {t("Privacy Policy")}
            </Link>
          </p>
        </>
      )}
    </Modal>
  );
}

const WalletConnectIcon = () => (
  <span className="grid size-7 place-items-center rounded-md bg-[#3396ff]">
    <svg viewBox="0 0 24 24" className="size-[18px]" fill="#fff" aria-hidden>
      <path d="M6.4 8.7c3.1-3 8.1-3 11.200 0l.4.370a.4.4 0 0 1 0 .560l-1.300 1.240a.2.2 0 0 1-.280 0l-.510-.500a5.700 5.700 0 0 0-7.820 0l-.550.530a.2.2 0 0 1-.280 0L5.960 9.660a.4.4 0 0 1 0-.560L6.400 8.700Zm13.830 2.560 1.140 1.100a.4.4 0 0 1 0 .560l-5.140 5a.4.4 0 0 1-.560 0l-3.650-3.550a.1.1 0 0 0-.140 0l-3.650 3.550a.4.4 0 0 1-.560 0l-5.140-5a.4.4 0 0 1 0-.560l1.140-1.100a.4.4 0 0 1 .560 0l3.650 3.550a.1.1 0 0 0 .140 0l3.650-3.550a.4.4 0 0 1 .560 0l3.650 3.550a.1.1 0 0 0 .140 0l3.650-3.550a.4.4 0 0 1 .560 0Z" />
    </svg>
  </span>
);

/** WalletConnect's code to scan, drawn in the site's own squares, with a link for the same device. */
function QrStep({ uri, onBack, phone }: { uri: string; onBack: () => void; phone: boolean }) {
  const t = useT();
  const qr = useMemo(() => encode(uri, { ecc: "M", border: 0 }), [uri]);
  const n = qr.size;
  const d = useMemo(() => {
    let p = "";
    const mid = n / 2;
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) if (qr.data[y][x] && !(Math.abs(x + 0.5 - mid) < 4.5 && Math.abs(y + 0.5 - mid) < 4.5)) p += `M${x} ${y}h1v1h-1z`;
    return p;
  }, [qr, n]);
  return (
    <div className="flex flex-col items-center text-center">
      <p className="mb-4 text-[13px] text-muted">{phone ? t("Open your wallet app to confirm.") : t("Scan it with your wallet's camera, then confirm on the phone.")}</p>
      <div className="relative rounded-[16px] bg-[#f8f9f8] p-4">
        <svg viewBox={`0 0 ${n} ${n}`} className="size-[232px]" shapeRendering="crispEdges" role="img" aria-label="WalletConnect QR">
          <path d={d} fill="#0a0a0a" />
        </svg>
        <span className="absolute top-1/2 left-1/2 grid size-[50px] -translate-1/2 place-items-center rounded-[12px] bg-[#0a0a0a]">
          <LogoMark size={36} still />
        </span>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
        <a href={uri} className="inline-flex h-9 items-center rounded-full border border-line-2 px-4 text-[13px] font-medium hover:border-accent">
          {t("Open a wallet app")}
        </a>
        <Copy text={uri} className="h-9 rounded-full border border-line-2 px-4 !font-sans text-[13px] font-medium !text-ink">
          {t("Copy link")}
        </Copy>
      </div>
      <button type="button" onClick={onBack} className="mt-4 text-[12.5px] text-muted hover:text-ink">
        ← {t("Other wallets")}
      </button>
    </div>
  );
}

export function useClickOutside(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const on = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && close();
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("mousedown", on);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", on);
      document.removeEventListener("keydown", key);
    };
  }, [open, close]);
  return ref;
}

/** The connect button, or the account chip with its menu once connected. */
export function AccountButton() {
  const t = useT();
  const { address, isConnected, wrongNetwork, status, wallet } = useWallet();
  const [switching, setSwitching] = useState(false);
  const { data: wei } = useNativeBalance(isConnected ? address : undefined);
  const bal = wei == null ? undefined : fromUnits(wei);
  const { data: profile } = useProfile(isConnected ? address : undefined);
  const [open, setOpen] = useState(false);
  const ref = useClickOutside(open, () => setOpen(false));

  if (!isConnected || !address)
    return (
      <Button size="sm" variant="outline" className="h-9" disabled={status === "reconnecting"} onClick={requestConnect}>
        {status === "reconnecting" ? (
          t("Connecting…")
        ) : (
          <>
            {/* on a phone the header has room for one word */}
            <span className="sm:hidden">{t("Connect")}</span>
            <span className="max-sm:hidden">{t("Connect wallet")}</span>
          </>
        )}
      </Button>
    );

  if (wrongNetwork)
    return (
      <Button
        size="sm"
        variant="danger"
        className="h-9"
        disabled={switching}
        onClick={() => {
          setSwitching(true);
          switchNetwork()
            .catch(() => {})
            .finally(() => setSwitching(false));
        }}
      >
        {switching ? t("Switching…") : t("Switch to {network}", { network: NETWORK.name })}
      </Button>
    );

  const item = "flex h-9 items-center justify-between rounded-[8px] px-3 text-[13px] text-muted hover:bg-panel-2 hover:text-ink";
  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex h-9 items-center gap-2 rounded-full border border-line-2 bg-panel pr-3 pl-1 shadow-[inset_0_1px_0_rgba(248,249,248,0.12)] transition hover:border-accent/60"
      >
        <Avatar src={profile?.avatar} address={address} size={26} />
        <span className="hidden flex-col items-start leading-none sm:flex">
          <span className="max-w-[110px] truncate text-[12.5px] font-medium">{profile?.name || shortAddr(address, 5, 4)}</span>
          <span className="num mt-0.5 text-[10.5px] text-muted">{bal != null ? fmtOkb(bal, 3) : "…"}</span>
        </span>
      </button>
      {open && (
        <div className="panel frame rise absolute right-0 z-50 mt-2 w-[260px] p-2" role="menu">
          <div className="mb-1 border-b border-line px-3 pt-2 pb-3">
            <div className="flex items-center gap-1.5 text-[11.5px] text-muted">
              {wallet?.icon && <img src={wallet.icon} alt="" className="size-4 rounded" />}
              {wallet?.name || t("Wallet")}
            </div>
            <Copy text={address} className="mt-1.5 text-[12.5px] text-ink">
              {shortAddr(address, 8, 6)}
            </Copy>
            <div className="num mt-1.5 text-[18px]">{bal != null ? fmtOkb(bal) : "—"}</div>
          </div>
          <Link role="menuitem" to="/profile" className={item} onClick={() => setOpen(false)}>
            {t("Profile")} <span>→</span>
          </Link>
          <Link role="menuitem" to="/quantum#key" className={item} onClick={() => setOpen(false)}>
            {t("Quantum key")} <span>→</span>
          </Link>
          <a role="menuitem" href={explorerUrl.address(address)} target="_blank" rel="noreferrer" className={item}>
            {t("View in explorer")} <span>↗</span>
          </a>
          <button
            role="menuitem"
            className={cx(item, "w-full text-down hover:text-down")}
            onClick={() => {
              void disconnectWallet();
              setOpen(false);
            }}
          >
            {t("Disconnect")} <span>⏻</span>
          </button>
        </div>
      )}
    </div>
  );
}
