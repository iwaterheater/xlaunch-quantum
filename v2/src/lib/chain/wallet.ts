// Wallets, without a React context: one module-level store that hooks read with useSyncExternalStore. Browser wallets
// are found by EIP-6963 (each announces itself with a name and an icon), phones connect through WalletConnect, and the
// last wallet comes back silently on load. Reads go through client.ts; a transaction is sent by the wallet, never
// signed here.
import { connect, createConfig, createStorage, disconnect, getConnection, injected, reconnect, sendTransaction, signMessage, switchChain, watchConnection, type Connector } from "@wagmi/core";
import { walletConnect } from "@wagmi/connectors";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";
import { encodeFunctionData, http, maxUint256, type Hex, type TransactionReceipt } from "viem";
import { dismiss, toast } from "@/components/toast";
import { BRAND } from "@/config/brand";
import { CHAIN_ID, CONTRACTS } from "@/config/contracts";
import { NETWORK, rpcUrl, WALLETCONNECT_ID, xlayer } from "@/config/network";
import { useT } from "@/lib/i18n";
import { erc20Abi } from "./abis";
import { chain } from "./client";
import { asRevert, RevertError, WrongNetworkError } from "./errors";
import { signedMessage } from "./message";

/** localStorage, or a stand-in where it is blocked: then the wallet just won't come back after a reload. */
const safeStorage = {
  getItem: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  setItem: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {}
  },
  removeItem: (k: string) => {
    try {
      localStorage.removeItem(k);
    } catch {}
  },
};

const WALLETCONNECT = "walletConnect";
const config = createConfig({
  chains: [xlayer],
  connectors: [
    injected({ shimDisconnect: true }),
    // our own QR code in the connect dialog (components/wallet.tsx): the stock one brings a megabyte of its own interface
    walletConnect({
      projectId: WALLETCONNECT_ID,
      showQrModal: false,
      metadata: { name: BRAND, description: `${BRAND} on ${NETWORK.name}`, url: location.origin, icons: [`${location.origin}/brand/mark-192.png`] },
    }),
  ],
  storage: createStorage({ key: "xl-wallet", storage: safeStorage }),
  transports: { [xlayer.id]: http(rpcUrl()) },
});

export type WalletStatus = "disconnected" | "connecting" | "reconnecting" | "connected";
interface State {
  status: WalletStatus;
  /** Lowercase. */
  address?: string;
  /** The network the wallet is on. */
  chainId?: number;
  wallet?: { id: string; name: string; icon: string };
}
const read = (): State => {
  const c = getConnection(config);
  return {
    status: c.status,
    address: c.address?.toLowerCase(),
    chainId: c.chainId,
    wallet: c.connector && { id: c.connector.id, name: c.connector.name, icon: c.connector.icon ?? "" },
  };
};
let state = read();
const subs = new Set<() => void>();
watchConnection(config, {
  onChange: () => {
    state = read();
    subs.forEach((f) => f());
  },
});
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};

// ---------- wallets to pick from ----------
export interface WalletOption {
  id: string;
  name: string;
  /** A data URL from the wallet itself, or empty. */
  icon: string;
  /** Connects by a QR code or a link instead of an extension. */
  remote: boolean;
  connector: Connector;
}

/** The wallets this browser has, then WalletConnect. The plain "injected" one is offered only when nothing announced
 *  itself: older wallets, and some wallets' own browsers. */
export function walletOptions(): WalletOption[] {
  const all = config.connectors;
  const announced = all.filter((c) => c.type === "injected" && c.id !== "injected");
  const plain = all.filter((c) => c.id === "injected" && !announced.length && !!(window as { ethereum?: unknown }).ethereum);
  const seen = new Set<string>();
  return [...announced, ...plain, ...all.filter((c) => c.id === WALLETCONNECT)]
    .filter((c) => !seen.has(c.id) && !!seen.add(c.id))
    .map((c) => ({ id: c.id, name: c.id === "injected" ? "Browser wallet" : c.name, icon: c.icon ?? "", remote: c.id === WALLETCONNECT, connector: c }));
}

/** Wallets to suggest when there is none: where to get each, and the link that opens this page inside its own browser
 *  on a phone. */
export const SUGGESTED_WALLETS: { id: string; name: string; icon: string; url: string; open: (page: string) => string }[] = [
  {
    id: "com.okex.wallet",
    name: "OKX Wallet",
    icon: "/wallets/okx.png",
    url: "https://web3.okx.com/download",
    open: (page) => `https://web3.okx.com/download?deeplink=${encodeURIComponent(`okx://wallet/dapp/url?dappUrl=${encodeURIComponent(page)}`)}`,
  },
  {
    id: "io.metamask",
    name: "MetaMask",
    icon: "/wallets/metamask.svg",
    url: "https://metamask.io/download",
    open: (page) => `https://metamask.app.link/dapp/${page.replace(/^https?:\/\//, "")}`,
  },
  {
    id: "com.trustwallet.app",
    name: "Trust Wallet",
    icon: "/wallets/trust.svg",
    url: "https://trustwallet.com/download",
    open: (page) => `https://link.trustwallet.com/open_url?coin_id=60&url=${encodeURIComponent(page)}`,
  },
];

// ---------- connecting ----------
const LAST_KEY = "xl-last-wallet";

/** Asks a wallet to connect (opens its popup). WalletConnect gives the address of its QR code to `onUri` first. */
export async function connectWallet(w: WalletOption, onUri?: (uri: string) => void) {
  const c = w.connector;
  if (getConnection(config).connector?.uid === c.uid && state.status === "connected") return;
  const onMessage = (m: { type: string; data?: unknown }) => {
    if (m.type === "display_uri" && typeof m.data === "string") onUri?.(m.data);
  };
  c.emitter.on("message", onMessage);
  try {
    await connect(config, { connector: c });
    safeStorage.setItem(LAST_KEY, c.id);
  } finally {
    c.emitter.off("message", onMessage);
  }
  // Connected on another network: ask to switch once. Refusing leaves the wallet connected; the header offers it again.
  if (state.chainId !== CHAIN_ID) await switchNetwork().catch(() => {});
}

export async function disconnectWallet() {
  safeStorage.removeItem(LAST_KEY);
  await disconnect(config).catch(() => {});
}

/** Asks the wallet to move to X Layer, adding it when the wallet doesn't know it. */
export async function switchNetwork() {
  const { connector } = getConnection(config);
  if (!connector) return;
  await switchChain(config, { chainId: CHAIN_ID, connector });
}

let restored = false;
/** Brings the last wallet back without a popup. */
export function restoreWallet() {
  if (restored) return;
  restored = true;
  const id = safeStorage.getItem(LAST_KEY);
  if (!id) return;
  state = { status: "reconnecting" };
  void (async () => {
    // Extensions announce themselves a little after the page starts: look for the wallet for up to 3 s.
    let c: Connector | undefined;
    for (let i = 0; i < 15 && !c; i++) {
      if (i) await new Promise((r) => setTimeout(r, 200));
      c = config.connectors.find((x) => x.id === id);
    }
    // not installed here (or switched off): the id stays for next time
    if (c) await reconnect(config, { connectors: [c] }).catch(() => []);
    state = read();
    subs.forEach((f) => f());
  })();
}

// ---------- hooks ----------
export function useWallet() {
  const s = useSyncExternalStore(subscribe, () => state);
  const isConnected = s.status === "connected" && !!s.address;
  return { ...s, isConnected, wrongNetwork: isConnected && s.chainId !== CHAIN_ID };
}

/** The connected wallet, for pages that only need to know who it is. */
export function useAccount() {
  const s = useWallet();
  return { address: s.isConnected ? s.address : undefined, isConnected: s.isConnected, status: s.status };
}

/** Signs a site action (message.ts) and returns the signature. */
export function useSignAction() {
  const t = useT();
  return useCallback(
    async (action: string, nonce: string, fields: Record<string, string | number> = {}): Promise<Hex> => {
      const { address, connector } = getConnection(config);
      if (!address || !connector) throw Object.assign(new Error("Connect a wallet first"), { code: "connect" });
      // Some wallets don't surface a new request while their own window is already open: after a few seconds without
      // an answer, say where to look and what to do.
      const hint = `sign-wait-${Date.now()}`;
      const timer = setTimeout(
        () =>
          toast({
            id: hint,
            tone: "info",
            ttl: 30_000,
            title: t("Confirm the signature in your wallet"),
            body: t("It's free and sends no transaction. No request in your wallet? Open the wallet yourself, or close its window and try again."),
          }),
        6000,
      );
      try {
        return await signMessage(config, { account: address, connector, message: signedMessage(action, address, nonce, fields) });
      } finally {
        clearTimeout(timer);
        dismiss(hint);
      }
    },
    [t],
  );
}
export type SignAction = ReturnType<typeof useSignAction>;

// ---------- transactions ----------
export interface Tx {
  to: string;
  data?: Hex;
  value?: bigint;
  /** A fixed gas limit, for calls whose cost an estimate gets wrong (a curve trade settles taxes and may open the
   *  pool); without it the gas is estimated, plus a third. */
  gas?: bigint;
}

/** Asks the wallet which network it is on right now: the id it reported earlier may be stale. */
async function walletChainId(c: Connector): Promise<number | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((r) => (timer = setTimeout(() => r(undefined), 10_000)));
  try {
    return await Promise.race([c.getChainId(), timeout]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Runs a transaction against the current state without sending it: returns the gas to give it, and throws the
 *  contract's reason when it would fail, so nobody signs (and pays for) a transaction that can't go through.
 *  `patient` retries for a few seconds: right after an approval, a node may not have seen it yet. */
async function dryRun(tx: Tx, from: string, patient: boolean): Promise<bigint | undefined> {
  for (let i = 0; ; i++) {
    try {
      const req = { account: from as Hex, to: tx.to as Hex, data: tx.data, value: tx.value };
      if (tx.gas) {
        await chain().call({ ...req, gas: tx.gas });
        return tx.gas;
      }
      const gas = await chain().estimateGas(req);
      return gas + gas / 3n;
    } catch (e) {
      const why = asRevert(e);
      if (!why) return tx.gas; // the node didn't answer: let the wallet try
      if (!patient || i >= 5) throw why;
      await sleep(1_000);
    }
  }
}

/** Sends a transaction through the wallet; resolves with its hash once the wallet accepted it. Refuses unless the
 *  wallet confirms, right now, that it is on X Layer. */
export async function sendTx(tx: Tx, opts: { patient?: boolean } = {}): Promise<Hex> {
  const { connector, address } = getConnection(config);
  if (!connector || !address) throw Object.assign(new Error("Connect a wallet first"), { code: "connect" });
  const on = await walletChainId(connector);
  if (on !== CHAIN_ID) throw new WrongNetworkError(on);
  const gas = await dryRun(tx, address, !!opts.patient);
  return sendTransaction(config, { account: address, connector, chainId: CHAIN_ID, to: tx.to as Hex, data: tx.data, value: tx.value, gas });
}

/** Waits until the transaction is in a block; throws with the contract's reason if it failed there. */
export async function waitTx(hash: Hex): Promise<TransactionReceipt> {
  const r = await chain().waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (r.status === "success") return r;
  // Ask the node to run it again where it stood, to learn why.
  let reason = "";
  try {
    const tx = await chain().getTransaction({ hash: r.transactionHash });
    await chain().call({ account: tx.from, to: tx.to, data: tx.input, value: tx.value, gas: tx.gas, blockNumber: r.blockNumber - 1n });
  } catch (e) {
    const why = asRevert(e);
    if (why instanceof RevertError) reason = why.reason;
  }
  throw new RevertError(reason);
}

/** Lets `spender` move at least `amount` of the wallet's `token`; asks the wallet only when it has to, and waits for
 *  the approval to be in a block. `max` approves any amount, for a coin sold through Uniswap's router again and again.
 *  Returns whether an approval was sent. */
export async function ensureAllowance(p: { token: string; spender: string; owner: string; amount: bigint; max?: boolean }, onAsk?: () => void, onSent?: (hash: Hex) => void): Promise<boolean> {
  const allowed = await chain().readContract({ address: p.token as Hex, abi: erc20Abi, functionName: "allowance", args: [p.owner as Hex, p.spender as Hex] });
  if (allowed >= p.amount) return false;
  onAsk?.();
  const hash = await sendTx({ to: p.token, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [p.spender as Hex, p.max ? maxUint256 : p.amount] }) });
  onSent?.(hash);
  await waitTx(hash);
  return true;
}

// ---------- balances ----------
export const nativeBalance = (owner: string) => chain().getBalance({ address: owner as Hex });
export const erc20Balance = (token: string, owner: string) => chain().readContract({ address: token as Hex, abi: erc20Abi, functionName: "balanceOf", args: [owner as Hex] });

/** An ERC-20 balance in raw units, refreshed every few seconds. */
export function useErc20Balance(token: string | undefined, owner: string | undefined, refetchInterval = 8_000) {
  return useQuery({
    queryKey: ["erc20-balance", token, owner],
    queryFn: () => erc20Balance(token!, owner!),
    enabled: !!token && !!owner,
    refetchInterval,
  });
}

/** The wallet's OKB in wei. */
export function useNativeBalance(owner: string | undefined, refetchInterval = 15_000) {
  return useQuery({
    queryKey: ["native-balance", owner],
    queryFn: () => nativeBalance(owner!),
    enabled: !!owner,
    refetchInterval,
  });
}

/** The wallet's balance of what a trade pays with: OKB itself for the native pair, the token for any other. */
export function usePayBalance(token: string | undefined, owner: string | undefined, refetchInterval = 8_000) {
  const native = token === CONTRACTS.wokb;
  const okb = useNativeBalance(native ? owner : undefined, refetchInterval);
  const erc = useErc20Balance(native ? undefined : token, owner, refetchInterval);
  return native ? okb : erc;
}
