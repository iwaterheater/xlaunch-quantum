import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { Hex } from "viem";
import { unlockQuantum } from "@/components/quantum";
import { cleanSymbol } from "@/components/token";
import { TxLine, useTxAction, type TxStatus } from "@/components/tx";
import { Badge, Button, Copy, cx, Modal, SectionHead, Skeleton, TokenImage } from "@/components/ui";
import { requestConnect } from "@/components/wallet";
import { explorerUrl } from "@/config/network";
import { useMoney, useUser } from "@/lib/api";
import { isAddress, normalizeAddress, sameAddress } from "@/lib/chain/address";
import { fromUnits, toUnits, trimDecimals, unitsText } from "@/lib/chain/units";
import { useAccount } from "@/lib/chain/wallet";
import { fmtCoin, fmtNum, shortAddr, shortDate } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { useQuantumKey } from "@/lib/pq/keystore";
import { cancelRecoveryTx, claimCall, depositTx, finishRecoveryTx, guardianCall, orderTx, sendCall, rememberedVault, rememberVault, startRecoveryTx, useAssets, useRefreshVault, useVault, vaultAt, type Call, type Vault } from "@/lib/pq/vault";
import { badCls, inputCls } from "../create/fields";
import { batches, waits } from "../profile/CreatorFees";
import { useWalletRewards } from "../token/api";
import { collectManyData } from "../token/Claim";

// The vault: tokens that move only with their owner's quantum key. Shown once its contracts are deployed
// (config/quantum.ts).

export function VaultSection() {
  const t = useT();
  const { address } = useAccount();
  const { key } = useQuantumKey(address);
  const [other, setOther] = useState<string | undefined>(undefined);
  useEffect(() => setOther(address && rememberedVault(address)), [address]);
  const use = useCallback(
    (a: string | undefined) => {
      if (address) rememberVault(address, a);
      setOther(a);
    },
    [address],
  );
  const { data: vault, isError } = useVault(key?.fingerprint, other);
  return (
    <section id="vault" className="scroll-mt-24">
      <SectionHead eyebrow={t("Vault")} title={t("Tokens that move only with your quantum key.")} sub={t("A small contract of your own on X Layer. Your wallet pays the gas and has no other say in it.")} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,0.65fr)]">
        {!address ? (
          <Start title={t("Connect your wallet")} text={t("The vault belongs to your quantum key, and the key to your wallet.")}>
            <Button onClick={requestConnect}>{t("Connect wallet")}</Button>
          </Start>
        ) : !key ? (
          <Start title={t("First, a quantum key")} text={t("The vault answers to your quantum key and to nothing else. Make one above, then come back.")}>
            <Button onClick={() => document.getElementById("key")?.scrollIntoView({ behavior: "smooth" })}>{t("My quantum key")}</Button>
          </Start>
        ) : vault ? (
          vault.key === key.fingerprint ? (
            <OwnVault wallet={address} vault={vault} />
          ) : (
            <Start title={t("That vault answers to another key")} text={t("The key in this browser can't open {a}.", { a: shortAddr(vault.address) })}>
              {other && <Button onClick={() => use(undefined)}>{t("Back to my own vault")}</Button>}
            </Start>
          )
        ) : isError ? (
          <Start title={t("Couldn't reach the vault")} text={t("X Layer didn't answer. It tries again on its own.")} />
        ) : (
          <Skeleton className="h-[320px]" />
        )}
        <div className="space-y-4">
          <Rules />
          <ByAddress wallet={address} mine={key?.fingerprint} current={vault?.address} own={!other} onUse={use} />
        </div>
      </div>
    </section>
  );
}

function Start({ title, text, children }: { title: string; text: string; children?: ReactNode }) {
  return (
    <div className="panel frame flex min-h-[220px] flex-col justify-center p-5 sm:p-7">
      <h3 className="display text-[24px]">{title}</h3>
      <p className="mt-2 max-w-[520px] text-[14px] leading-relaxed text-muted">{text}</p>
      {children && <div className="mt-5 flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

function Rules() {
  const t = useT();
  const rules = [
    t("Lose the key and its backup, and what is inside is lost too, unless you set a guardian."),
    t("A guardian can hand the vault to a new key after a wait. Pick someone you trust, or a second wallet of yours."),
    t("The contracts can't be changed or stopped by anyone, us included. No outside firm has audited them yet: start small."),
    t("Dividends keep coming in. Some exchanges can't pay OKB out to a vault: send it from your wallet."),
  ];
  return (
    <div className="panel p-4 sm:p-5">
      <h3 className="text-[14.5px] font-semibold text-ink">{t("Before you put anything in")}</h3>
      <ul className="mt-2.5 space-y-2 text-[13px] leading-relaxed text-muted">
        {rules.map((r) => (
          <li key={r} className="flex gap-2.5">
            <i className="mt-[7px] size-1.5 shrink-0 rounded-[1.5px] bg-warn" />
            {r}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Creator fees on their way to the vault: still in the pools of its tokens, until somebody collects them. */
function usePoolFees(vault: string) {
  const { data: user, isError } = useUser(vault);
  const tokens = user?.creatorFees.tokens.filter((x) => x.mine) ?? [];
  const rows = tokens.filter(waits);
  // `named`: some token pays this vault. The sum alone would not do: it reads as nothing while the network is silent.
  return { rows, total: rows.reduce((s, x) => s + x.unclaimed, 0), native: rows.reduce((s, x) => s + x.unclaimed_native, 0), named: tokens.length > 0, known: !!user || isError };
}

/** The vault of the key in this browser. Creator fees can reach it before its contract exists, so what is there is shown
 *  either way; only one that nothing is meant for asks to be opened first. */
function OwnVault({ wallet, vault }: { wallet: string; vault: Vault }) {
  const { data: assets, isError } = useAssets(vault.address);
  const fees = usePoolFees(vault.address);
  if (!vault.open && !((assets || isError) && fees.known)) return <Skeleton className="h-[320px]" />;
  if (!vault.open && !assets?.length && !fees.named) return <NewVault wallet={wallet} vault={vault} />;
  return <VaultPanel wallet={wallet} vault={vault} />;
}

/** The key's vault before its contract exists: opening it is an order signed by the key, which also proves that the key
 *  works before anything goes in. Until then its address isn't shown. */
function NewVault({ wallet, vault }: { wallet: string; vault: Vault }) {
  const t = useT();
  const { busy, status, run } = useTxAction();
  const refresh = useRefreshVault();
  return (
    <Start title={t("Open your vault")} text={t("One transaction makes the contract. Your quantum key signs it, so you see that the key works before anything goes in. It costs only gas.")}>
      <Button
        size="lg"
        disabled={busy}
        onClick={async () => {
          if (await unlockQuantum(wallet)) await run({ title: t("Opening your vault"), tx: () => orderTx(wallet, vault, []), done: t("Your vault is open."), onDone: refresh });
        }}
      >
        {busy ? t("Opening…") : t("Open the vault")}
      </Button>
      <TxLine status={status} className="w-full" />
    </Start>
  );
}

type Dialog = "in" | "out" | "guardian";

function VaultPanel({ wallet, vault }: { wallet: string; vault: Vault }) {
  const t = useT();
  const money = useMoney();
  const { data: assets } = useAssets(vault.address);
  const { data: rewards } = useWalletRewards(vault.address);
  const fees = usePoolFees(vault.address);
  const { busy, status, setStatus, run } = useTxAction();
  const refresh = useRefreshVault();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [pick, setPick] = useState<string>();
  // the server remembers a pool's sum for a while: what was just collected isn't offered again
  const [collected, setCollected] = useState(0);
  const waiting = (rewards ?? []).filter((r) => r.claimable_native > 0);
  const total = assets?.reduce((s, a) => s + (a.value ?? 0), 0) ?? 0;
  /** Opens the key if need be, has it sign the calls and sends the order. */
  const order = async (title: string, calls: Call[], done: string) => {
    if (!(await unlockQuantum(wallet))) return false;
    return run({ title, tx: () => orderTx(wallet, vault, calls), done, onDone: refresh });
  };
  /** Collecting takes no signature of the key: anybody may do it, and the money can only go to the vault. */
  const collect = async () => {
    for (const job of batches(fees.rows)) {
      const a = money(job.rows.reduce((s, x) => s + x.unclaimed, 0));
      if (!(await run({ title: t("Claiming fees"), tx: { to: job.locker, data: collectManyData(job.rows.map((x) => x.position_id)) }, done: t("Claimed about {a} into your vault.", { a }), onDone: refresh }))) return;
    }
    setCollected(fees.native);
  };
  const show = (d: Dialog, token?: string) => {
    setPick(token);
    setStatus(null);
    setDialog(d);
  };
  const close = useCallback(() => setDialog(null), []);
  return (
    <div className="panel frame flex flex-col overflow-hidden">
      {vault.next && (
        <div className="border-b border-down/40 bg-down/[0.08] px-4 py-3.5 sm:px-5">
          <div className="text-[14.5px] font-semibold text-down">{vault.next.at * 1000 > Date.now() ? t("Your guardian is handing this vault to another key on {date}", { date: shortDate(vault.next.at) }) : t("Another key can take this vault at any moment")}</div>
          <p className="mt-1 text-[13px] leading-relaxed text-muted">
            {t("The new key is {k}. If you didn't ask for this, refuse it now: any order signed by your key calls it off.", { k: shortAddr(vault.next.key, 8, 6) })}
          </p>
          <Button size="sm" variant="danger" className="mt-3" disabled={busy} onClick={() => order(t("Refusing the hand-over"), [], t("The hand-over is off. The vault stays with your key."))}>
            {t("Refuse it")}
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-end justify-between gap-4 p-4 sm:p-5">
        <div>
          <div className="label text-[10px]">{t("In your vault")}</div>
          <div className="display num mt-1.5 text-[36px] leading-none">{assets ? money(total) : "—"}</div>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-muted">
            {vault.open ? (
              <Copy text={vault.address} className="text-[12px]">
                {shortAddr(vault.address, 8, 6)}
              </Copy>
            ) : (
              <span className="num">{shortAddr(vault.address, 8, 6)}</span>
            )}
            <a href={explorerUrl.address(vault.address)} target="_blank" rel="noreferrer" className="hover:text-ink">
              {t("Explorer")} ↗
            </a>
            {vault.open && <span className="num">{t("orders signed: {n}", { n: Number(vault.nonce) })}</span>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {vault.open ? (
            <Button onClick={() => show("in")}>{t("Put in")}</Button>
          ) : (
            !assets?.length && (
              <Button disabled={busy} onClick={() => order(t("Opening your vault"), [], t("Your vault is open."))}>
                {t("Open the vault")}
              </Button>
            )
          )}
          <Button variant={vault.open || !assets?.length ? "outline" : undefined} disabled={!assets?.length} onClick={() => show("out")}>
            {t("Take out")}
          </Button>
        </div>
      </div>
      {!vault.open && <p className="border-t border-line px-4 py-3 text-[13px] leading-relaxed text-muted sm:px-5">{t("Its contract isn't made yet. The first thing your key signs here makes it, in the same transaction.")}</p>}
      {fees.rows.length > 0 && fees.native !== collected && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-accent-soft px-4 py-3 sm:px-5">
          <span className="text-[13.5px] text-ink">
            {t("Your creator fees waiting in the pools")}: <b className="num font-semibold text-accent">{money(fees.total)}</b>
          </span>
          <Button size="sm" disabled={busy} onClick={collect}>
            {t("Claim into the vault")}
          </Button>
        </div>
      )}
      <div className="flex-1 border-t border-line">
        {!assets ? (
          <Skeleton className="m-4 h-24" />
        ) : !assets.length ? (
          <p className="px-5 py-8 text-center text-[13.5px] text-muted">{t("Nothing inside.")}</p>
        ) : (
          assets.map((a) => (
            <div key={a.token} className="flex items-center gap-3 border-t border-line px-4 py-2.5 first:border-t-0 sm:px-5">
              <TokenImage src={a.image} address={a.token} size={30} rounded="rounded-[9px]" />
              <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold">
                <span translate="no">{cleanSymbol(a.symbol)}</span> {a.name !== a.symbol && <span className="text-[12px] font-normal text-muted">{a.name}</span>}
              </span>
              <span className="num text-right text-[13px]">
                {fmtNum(a.amount)}
                <span className="block text-[11px] text-muted">{a.value == null ? "—" : money(a.value)}</span>
              </span>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => show("out", a.token)}>
                {t("Take out")}
              </Button>
            </div>
          ))
        )}
      </div>
      {waiting.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-gold-soft px-4 py-3 sm:px-5">
          <span className="text-[13.5px] text-ink">
            {t("Dividends waiting for the vault")}: <b className="num font-semibold text-gold">{money(waiting.reduce((s, r) => s + r.claimable, 0))}</b>
          </span>
          <Button
            size="sm"
            disabled={busy}
            onClick={() => order(t("Claiming dividends"), waiting.slice(0, 12).map((r) => claimCall(r.distributor)), t("The dividends are in your vault."))}
          >
            {t("Claim into the vault")}
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-[13px] sm:px-5">
        <span className="flex items-center gap-2 text-muted">
          {t("Guardian")}
          {vault.guardian ? (
            <>
              <span className="num text-ink">{shortAddr(vault.guardian)}</span>
              <span>· {t("hands over after {n} days", { n: Math.round(vault.delaySeconds / 86400) })}</span>
            </>
          ) : (
            <Badge tone="warn">{t("none")}</Badge>
          )}
        </span>
        <Button size="sm" variant={vault.guardian ? "ghost" : "outline"} disabled={busy} onClick={() => show("guardian")}>
          {vault.guardian ? t("Change") : t("Set a guardian")}
        </Button>
      </div>
      <TxLine status={status} className="border-t border-line px-4 py-3 sm:px-5" />
      <Modal open={dialog === "in"} onClose={close} title={t("Put in")} width={440}>
        {dialog === "in" && <Move from={wallet} fixedTo={vault.address} onClose={close} />}
      </Modal>
      <Modal open={dialog === "out"} onClose={close} title={t("Take out")} width={440}>
        {dialog === "out" && <Move from={vault.address} first={pick} to={wallet} busy={busy} status={status} onOrder={order} onClose={close} />}
      </Modal>
      <Modal open={dialog === "guardian"} onClose={close} title={t("Guardian")} width={440}>
        {dialog === "guardian" && <Guardian wallet={wallet} vault={vault} busy={busy} status={status} onOrder={order} onClose={close} />}
      </Modal>
    </div>
  );
}

type OrderFn = (title: string, calls: Call[], done: string) => Promise<boolean>;

const ALL = "*";

/** Moves an asset: from the wallet into the vault (an ordinary transfer), or out of it (an order the key signs). */
function Move({ from, fixedTo, to: defaultTo, first, onOrder, onClose, busy: ordering, status: orderStatus }: { from: string; fixedTo?: string; to?: string; first?: string; onOrder?: OrderFn; onClose: () => void; busy?: boolean; status?: TxStatus | null }) {
  const t = useT();
  const money = useMoney();
  const { data: assets } = useAssets(from);
  const own = useTxAction();
  const refresh = useRefreshVault();
  const [token, setToken] = useState(first);
  const [amount, setAmount] = useState("");
  const [to, setTo] = useState(defaultTo ?? "");
  const out = !!onOrder;
  const busy = out ? !!ordering : own.busy;
  const status = out ? orderStatus : own.status;
  // one order can carry everything out at once, for instance to the vault of a new key
  const everything = out && token === ALL;
  const a = everything ? undefined : assets?.find((x) => x.token === (token ?? assets[0]?.token));
  const raw = a ? toUnits(amount, a.decimals) : 0n;
  // the wallet needs some OKB for gas, the vault doesn't
  const keep = !out && a?.token === "okb" ? 2n * 10n ** 15n : 0n;
  const most = a ? (a.raw > keep ? a.raw - keep : 0n) : 0n;
  const over = !!a && raw > most;
  const dest = fixedTo ?? normalizeAddress(to);
  const badTo = !fixedTo && !!to && !dest;
  const self = out && sameAddress(dest, from);
  const ready = (everything ? !!assets?.length : !!a && raw > 0n && !over) && !!dest && !self;
  async function go(e: FormEvent) {
    e.preventDefault();
    if (!ready || !dest || busy) return;
    if (everything) {
      if (await onOrder!(t("Taking everything out"), assets!.map((x) => sendCall(x, x.raw, dest)), t("Everything was sent to {to}.", { to: shortAddr(dest) }))) onClose();
      return;
    }
    if (!a) return;
    const what = fmtCoin(fromUnits(raw, a.decimals), cleanSymbol(a.symbol));
    const ok = out
      ? await onOrder(t("Taking {a} out", { a: what }), [sendCall(a, raw, dest)], t("{a} is on its way to {to}.", { a: what, to: shortAddr(dest) }))
      : await own.run({ title: t("Putting {a} in", { a: what }), tx: depositTx(a, raw, dest), done: t("{a} is in your vault.", { a: what }), onDone: refresh });
    if (ok) onClose();
  }
  if (!assets) return <Skeleton className="h-40" />;
  if (!assets.length) return <p className="py-6 text-center text-[13.5px] text-muted">{out ? t("Nothing inside.") : t("Your wallet holds nothing the vault could take.")}</p>;
  return (
    <form onSubmit={go} className="space-y-3.5">
      <div className="max-h-[210px] overflow-y-auto rounded-[12px] border border-line">
        {out && assets.length > 1 && (
          <button type="button" onClick={() => setToken(ALL)} className={cx("flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left text-[13.5px] font-semibold", everything ? "bg-accent-soft" : "hover:bg-panel-2")}>
            {t("Everything at once")}
            <span className="num text-[12.5px] font-normal text-subtle">{money(assets.reduce((s, x) => s + (x.value ?? 0), 0))}</span>
          </button>
        )}
        {assets.map((x) => (
          <button
            key={x.token}
            type="button"
            onClick={() => {
              setToken(x.token);
              setAmount("");
            }}
            className={cx("flex w-full items-center gap-3 border-t border-line px-3 py-2 text-left first:border-t-0", x === a ? "bg-accent-soft" : "hover:bg-panel-2")}
          >
            <TokenImage src={x.image} address={x.token} size={26} rounded="rounded-[8px]" />
            <span translate="no" className="min-w-0 flex-1 truncate text-[13.5px] font-semibold">
              {cleanSymbol(x.symbol)}
            </span>
            <span className="num text-right text-[12.5px]">
              {fmtNum(x.amount)} <span className="text-subtle">{x.value == null ? "" : money(x.value)}</span>
            </span>
          </button>
        ))}
      </div>
      <div className={cx("relative", everything && "hidden")}>
        <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(",", "."))} placeholder="0" aria-label={t("Amount")} className={cx(inputCls, "num pr-20 text-[15px]", over && badCls)} />
        <button type="button" onClick={() => a && setAmount(trimDecimals(unitsText(most, a.decimals), a.decimals))} className="absolute top-1/2 right-2 h-7 -translate-y-1/2 rounded-full border border-line-2 px-2.5 text-[12px] font-medium text-muted hover:border-accent/60 hover:text-ink">
          {t("All")}
        </button>
      </div>
      {over && <p className="text-[12.5px] text-down">{keep && raw <= a.raw ? t("Leave a little OKB in the wallet for gas.") : t("There is less than that.")}</p>}
      {!fixedTo && (
        <div>
          <label className="label mb-1.5 block text-[10px]" htmlFor="vault-to">
            {t("To")}
          </label>
          <input id="vault-to" value={to} onChange={(e) => setTo(e.target.value.trim())} placeholder="0x…" spellCheck={false} className={cx(inputCls, "num text-[12.5px]", (badTo || self) && badCls)} />
          {badTo && <p className="mt-1.5 text-[12.5px] text-down">{t("That is not an address.")}</p>}
          {self && <p className="mt-1.5 text-[12.5px] text-down">{t("That is the vault itself.")}</p>}
          {dest && !self && !sameAddress(dest, defaultTo) && <p className="mt-1.5 text-[12.5px] text-warn">{t("Not your connected wallet. Check every character: this can't be undone.")}</p>}
        </div>
      )}
      <Button type="submit" className="w-full" disabled={!ready || busy}>
        {busy ? t("Working…") : out ? t("Sign with my key and send") : t("Put in")}
      </Button>
      <p className="text-center text-[12px] text-subtle">{out ? t("Your quantum key signs the order, your wallet carries it and pays the gas.") : t("An ordinary transfer from your wallet.")}</p>
      <TxLine status={status ?? null} />
    </form>
  );
}

function Guardian({ wallet, vault, busy, status, onOrder, onClose }: { wallet: string; vault: Vault; busy: boolean; status: TxStatus | null; onOrder: OrderFn; onClose: () => void }) {
  const t = useT();
  const [who, setWho] = useState(vault.guardian ?? "");
  const [days, setDays] = useState(String(vault.guardian ? Math.round(vault.delaySeconds / 86400) : 30));
  const g = normalizeAddress(who);
  const n = Number(days);
  const badDays = !Number.isInteger(n) || n < 7 || n > 365;
  const me = sameAddress(g, wallet);
  return (
    <form
      className="space-y-3.5"
      onSubmit={async (e) => {
        e.preventDefault();
        if (g && !badDays && !busy && (await onOrder(t("Setting the guardian"), [guardianCall(vault, g, n)], t("Your guardian is set.")))) onClose();
      }}
    >
      <p className="text-[13.5px] leading-relaxed text-muted">{t("If you lose your quantum key, the guardian can hand the vault to a new one. It takes the days you set here, and your key can refuse at any time before that.")}</p>
      <div>
        <label className="label mb-1.5 block text-[10px]" htmlFor="guardian">
          {t("Guardian's wallet")}
        </label>
        <input id="guardian" value={who} onChange={(e) => setWho(e.target.value.trim())} placeholder="0x…" spellCheck={false} className={cx(inputCls, "num text-[12.5px]", !!who && !g && badCls)} />
        {!!who && !isAddress(who) && <p className="mt-1.5 text-[12.5px] text-down">{t("That is not an address.")}</p>}
        {me && <p className="mt-1.5 text-[12.5px] text-warn">{t("This is the wallet you are using. If it is stolen, the thief is your guardian: a second wallet kept apart is better.")}</p>}
      </div>
      <div>
        <label className="label mb-1.5 block text-[10px]" htmlFor="guardian-days">
          {t("Wait, in days (7 to 365)")}
        </label>
        <input id="guardian-days" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ""))} className={cx(inputCls, "num w-[120px]", badDays && badCls)} />
      </div>
      <p className="rounded-[10px] border border-warn/40 bg-warn/5 px-3 py-2 text-[12.5px] leading-snug text-warn">{t("Whoever holds the guardian's wallet can take the vault once the wait is over and nobody refuses. Look in here more often than that.")}</p>
      <Button type="submit" className="w-full" disabled={!g || badDays || busy}>
        {busy ? t("Working…") : t("Sign with my key and send")}
      </Button>
      {vault.guardian && (
        <Button
          type="button"
          variant="ghost"
          className="w-full"
          disabled={busy}
          onClick={async () => {
            if (await onOrder(t("Removing the guardian"), [guardianCall(vault, null, 0)], t("The vault has no guardian now."))) onClose();
          }}
        >
          {t("Go without a guardian")}
        </Button>
      )}
      <TxLine status={status} />
    </form>
  );
}

/** Another vault by its address: for its guardian, and for whoever holds the new key. */
function ByAddress({ wallet, mine, current, own, onUse }: { wallet: string | undefined; mine: Hex | undefined; current: string | undefined; own: boolean; onUse: (a: string | undefined) => void }) {
  const t = useT();
  const { busy, status, run } = useTxAction();
  const [text, setText] = useState("");
  const [vault, setVault] = useState<Vault | null>(null);
  const [error, setError] = useState("");
  const [looking, setLooking] = useState(false);
  const [newKey, setNewKey] = useState("");
  const a = normalizeAddress(text);
  async function look(e?: FormEvent) {
    e?.preventDefault();
    if (!a) return;
    setLooking(true);
    setError("");
    try {
      const v = await vaultAt(a);
      setVault(v);
      if (!v) setError(t("There is no vault at this address."));
    } catch {
      setError(t("X Layer can't be reached right now."));
    } finally {
      setLooking(false);
    }
  }
  const after = () => void look();
  const guard = !!vault && sameAddress(vault.guardian, wallet);
  const heir = !!vault?.next && vault.next.key === mine;
  const ripe = !!vault?.next && vault.next.at * 1000 <= Date.now();
  const okKey = /^0x[0-9a-fA-F]{64}$/.test(newKey.trim());
  return (
    <div className="panel p-4 sm:p-5">
      <h3 className="text-[14.5px] font-semibold text-ink">{t("Another vault")}</h3>
      <p className="mt-1 text-[13px] leading-relaxed text-muted">{t("For guardians, and for taking a vault over with a new key.")}</p>
      {!own && current && (
        <button type="button" onClick={() => onUse(undefined)} className="mt-2 text-[13px] font-medium text-accent hover:underline">
          ← {t("Back to my own vault")}
        </button>
      )}
      <form onSubmit={look} className="mt-3 flex gap-2">
        <input value={text} onChange={(e) => setText(e.target.value.trim())} placeholder={t("Vault address, 0x…")} aria-label={t("Vault address")} spellCheck={false} className={cx(inputCls, "num text-[12.5px]")} />
        <Button type="submit" variant="outline" className="h-10" disabled={!a || looking}>
          {looking ? "…" : t("Look up")}
        </Button>
      </form>
      {error && <p className="mt-2 text-[12.5px] text-down">{error}</p>}
      {vault && (
        <div className="mt-3 space-y-2.5 rounded-[12px] border border-line bg-panel-2 p-3 text-[12.5px] text-muted">
          <div className="flex justify-between gap-3">
            <span>{t("Answers to the key")}</span>
            <span className="num text-ink">{shortAddr(vault.key, 8, 6)}</span>
          </div>
          <div className="flex justify-between gap-3">
            <span>{t("Guardian")}</span>
            <span className="num text-ink">{vault.guardian ? (guard ? t("you") : shortAddr(vault.guardian)) : t("none")}</span>
          </div>
          {vault.next && (
            <div className="flex justify-between gap-3 text-warn">
              <span>{ripe ? t("Can be taken over by") : t("Goes on {date} to", { date: shortDate(vault.next.at) })}</span>
              <span className="num">{shortAddr(vault.next.key, 8, 6)}</span>
            </div>
          )}
          {vault.key === mine && vault.address !== current && (
            <Button size="sm" className="w-full" onClick={() => onUse(vault.address)}>
              {t("Use this vault")}
            </Button>
          )}
          {guard && !vault.next && (
            <>
              <input value={newKey} onChange={(e) => setNewKey(e.target.value)} placeholder={t("The new key's fingerprint, 0x…")} aria-label={t("The new key's fingerprint")} spellCheck={false} className={cx(inputCls, "num text-[11.5px]", !!newKey && !okKey && badCls)} />
              <p className="leading-snug">{t("The owner finds it on this page, under \"My quantum key\", after making a new key.")}</p>
              <Button size="sm" className="w-full" disabled={!okKey || busy} onClick={() => run({ title: t("Starting the hand-over"), tx: startRecoveryTx(vault.address, newKey.trim().toLowerCase() as Hex), done: t("The hand-over has begun. It takes {n} days.", { n: Math.round(vault.delaySeconds / 86400) }), onDone: after })}>
                {t("Hand it to this key")}
              </Button>
            </>
          )}
          {guard && vault.next && (
            <Button size="sm" variant="outline" className="w-full" disabled={busy} onClick={() => run({ title: t("Calling the hand-over off"), tx: cancelRecoveryTx(vault.address), done: t("The hand-over is off."), onDone: after })}>
              {t("Call the hand-over off")}
            </Button>
          )}
          {heir && ripe && wallet && (
            <Button
              size="sm"
              className="w-full"
              disabled={busy}
              onClick={async () => {
                if (!(await unlockQuantum(wallet))) return;
                if (await run({ title: t("Taking the vault over"), tx: () => finishRecoveryTx(wallet, vault), done: t("The vault answers to your key now."), onDone: after })) onUse(vault.address);
              }}
            >
              {t("Take it over with my key")}
            </Button>
          )}
          <TxLine status={status} />
        </div>
      )}
    </div>
  );
}
