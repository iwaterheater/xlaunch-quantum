import { defineChain } from "viem";
import { CHAIN_ID, CONTRACTS } from "./contracts";
import { NATIVE_QUOTE } from "./quotes";

/** An address as the site keeps it: lowercase, "0x" + 40 hex (lib/chain/address.ts normalizes what people paste). */
export type Address = string;

/** X Layer's own public node. Pages of any site may ask it. */
export const PUBLIC_RPC = "https://rpc.xlayer.tech";
const EXPLORER = "https://web3.okx.com/explorer/x-layer";

export const NETWORK = {
  chainId: CHAIN_ID,
  name: "X Layer",
  /** The coin gas is paid in, and the unit the API reports every amount in. */
  symbol: "OKB",
  explorer: EXPLORER,
  /** Wrapped OKB: the native pair's token. */
  quote: CONTRACTS.wokb as Address,
  /** The launch fee in OKB until the API reports the factory's current one. */
  launchCost: 0,
  /** OKB a coin's pool holds when it counts as graduated (other pairs: config/quotes.ts). */
  graduateAt: NATIVE_QUOTE.graduateAt,
} as const;

/** X Layer, as viem and the wallets describe it. The RPC here is what a wallet stores when it adds the network; the
 *  site's own reads go through our API (rpcUrl). */
export const xlayer = defineChain({
  id: CHAIN_ID,
  name: NETWORK.name,
  nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
  rpcUrls: { default: { http: [PUBLIC_RPC] } },
  blockExplorers: { default: { name: "OKX Explorer", url: EXPLORER } },
  contracts: { multicall3: { address: CONTRACTS.multicall } },
});

/** The site's WalletConnect project (cloud.reown.com): public, it travels to every visitor's browser anyway. */
export const WALLETCONNECT_ID = (import.meta.env.VITE_WALLETCONNECT_PROJECT_ID as string | undefined)?.trim() || "9b5bb43f5b1b043fb7e1f8eb038c2dd9";

/** Where reads go: our API's RPC proxy on this site. */
export const rpcUrl = () => `${location.origin}/api/rpc`;

/** Links into the block explorer. */
export const explorerUrl = {
  address: (a: string) => `${EXPLORER}/address/${a}`,
  tx: (h: string) => `${EXPLORER}/tx/${h}`,
  token: (a: string) => `${EXPLORER}/token/${a}`,
  block: (n: number | string) => `${EXPLORER}/block/${n}`,
};
