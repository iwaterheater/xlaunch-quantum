import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import type { Hex } from "viem";
import { CONTRACTS, SUPPLY, V3_FEE_BPS } from "@/config/contracts";
import { QUOTES, type Quote } from "@/config/quotes";
import { cleanSymbol } from "@/components/token";
import { ApiError, apiGet, useStats, useTokens } from "@/lib/api";
import { factoryAbi, lockerAbi, taxFactoryAbi } from "@/lib/chain/abis";
import { chain } from "@/lib/chain/client";
import type { LaunchKind } from "@/lib/chain/launch";
import type { LaunchPermit } from "@/lib/chain/permit";
import { fromUnits } from "@/lib/chain/units";

// What the launch form reads: the two factories' terms and pairs, what a first buy gets, and whether a ticker is taken.

/** What a V3 launch on a pair starts from. */
export interface PoolStart {
  kind: "v3";
  configId: bigint;
  /** The pair's token per launched token at the start, in whole units. */
  price0: number;
  /** For the first blocks no wallet but the creator's own first buy may hold more than this part of the supply. */
  maxWalletBps: number;
  restrictionBlocks: number;
}
/** What a dividend launch on a pair starts from: its curve. */
export interface CurveStart {
  kind: "tax";
  configId: bigint;
  price0: number;
  virtualToken: number;
  virtualQuote: number;
  /** Tokens the curve sells before the token graduates. */
  curveTokens: number;
  curveFeeBps: number;
}
export type Start = PoolStart | CurveStart;

/** A pair the form offers, with what each kind of launch gets on it; a missing one is closed for that kind. */
export interface LaunchPair {
  quote: Quote;
  v3?: PoolStart;
  tax?: CurveStart;
}

interface Terms {
  v3: { open: boolean; fee: bigint; creatorShareBps: number };
  tax: { open: boolean; fee: bigint; protocolFeeBps: number };
  pairs: LaunchPair[];
}

const priceAtTick = (tick: number, decimals: number) => 1.0001 ** tick * 10 ** (18 - decimals);

async function readTerms(): Promise<Terms> {
  const c = chain();
  const factory = { address: CONTRACTS.factory, abi: factoryAbi } as const;
  const taxFactory = { address: CONTRACTS.taxFactory, abi: taxFactoryAbi } as const;
  const [fee, open, share, taxFee, protocolFeeBps, taxCount, taxOpen, v3Configs] = await Promise.all([
    c.readContract({ ...factory, functionName: "launchFee" }),
    c.readContract({ ...factory, functionName: "launchEnabled" }),
    c.readContract({ address: CONTRACTS.locker, abi: lockerAbi, functionName: "defaultCreatorShareBps" }),
    c.readContract({ ...taxFactory, functionName: "launchFee" }),
    c.readContract({ ...taxFactory, functionName: "protocolFeeBps" }),
    c.readContract({ ...taxFactory, functionName: "launchConfigCount" }),
    c.readContract({ ...taxFactory, functionName: "launchEnabled" }),
    Promise.all(QUOTES.map((q) => c.readContract({ ...factory, functionName: "getLaunchConfig", args: [BigInt(q.configId)] }).catch(() => null))),
  ]);
  const taxConfigs = await Promise.all(Array.from({ length: Number(taxCount) }, (_, i) => c.readContract({ ...taxFactory, functionName: "getLaunchConfig", args: [BigInt(i)] }).catch(() => null)));
  const pairs = QUOTES.map((quote, i): LaunchPair => {
    const p: LaunchPair = { quote };
    const v = v3Configs[i];
    // a config that now names another token must never launch under this pair's name
    if (v?.enabled && v.pairToken.toLowerCase() === quote.address)
      p.v3 = { kind: "v3", configId: BigInt(quote.configId), price0: priceAtTick(v.initialTick, quote.decimals), maxWalletBps: v.maxWalletBps, restrictionBlocks: v.restrictionBlocks };
    const id = taxConfigs.findIndex((x) => x?.enabled && x.pairToken.toLowerCase() === quote.address);
    const x = taxConfigs[id];
    if (x) {
      const virtualToken = fromUnits(x.virtualToken);
      const virtualQuote = fromUnits(x.virtualQuote, quote.decimals);
      p.tax = { kind: "tax", configId: BigInt(id), price0: virtualQuote / virtualToken, virtualToken, virtualQuote, curveTokens: fromUnits(x.curveTokens), curveFeeBps: x.curveFeeBps };
    }
    return p;
  });
  return { v3: { open, fee, creatorShareBps: share }, tax: { open: taxOpen, fee: taxFee, protocolFeeBps }, pairs };
}

/** Under this many dollars in the pool OKB reaches it through, a pair can hardly be bought with OKB. */
export const THIN = 1_000;

/** The launch terms, and the pairs in the order the form shows them: OKB, USDC, then the stocks, the ones that trade
 *  best first. `depth` is dollars in the pool behind a pair, null for OKB itself and undefined while unknown. */
export function useLaunchpad() {
  const q = useQuery({ queryKey: ["launch-terms"], queryFn: readTerms, staleTime: 60_000, retry: 3 });
  const stats = useStats().data;
  const pairs = useMemo(() => {
    const depth = new Map((stats?.pairs ?? []).map((p) => [p.address, p.depth]));
    const usd = new Map((stats?.pairs ?? []).map((p) => [p.address, p.usd]));
    return (q.data?.pairs ?? QUOTES.map((quote): LaunchPair => ({ quote })))
      .map((p) => ({ ...p, depth: depth.get(p.quote.address), usd: usd.get(p.quote.address) ?? 0 }))
      .sort((a, b) => rank(a) - rank(b) || (b.depth ?? 0) - (a.depth ?? 0));
  }, [q.data, stats?.pairs]);
  return {
    loaded: !!q.data,
    error: q.error as Error | null,
    pairs,
    v3: q.data?.v3 ?? { open: true, fee: 0n, creatorShareBps: stats?.creatorShareBps ?? 7000 },
    tax: q.data?.tax ?? { open: true, fee: 0n, protocolFeeBps: stats?.protocolFeeBps ?? 2000 },
  };
}
const rank = (p: LaunchPair) => (p.quote.kind === "native" ? 0 : p.quote.kind === "stable" ? 1 : 2);

export interface FirstBuy {
  /** Tokens it gets. */
  tokens: number;
  /** What reaches the pool or the curve after its fees, in the pair's token. */
  net: number;
  /** The price after it. */
  price: number;
  /** It would buy out the whole curve and graduate the token on the spot. */
  clears: boolean;
}

/** What a first buy of `amount` (whole pair tokens) gets, by the pool's and the curve's own formulas. */
export function firstBuy(s: Start, amount: number, buyTaxBps: number): FirstBuy {
  if (s.kind === "v3") {
    const net = amount * (1 - V3_FEE_BPS / 10_000);
    const s0 = Math.sqrt(s.price0);
    const s1 = s0 + net / (SUPPLY * s0);
    return { tokens: SUPPLY * s0 * (1 / s0 - 1 / s1), net, price: s1 * s1, clears: false };
  }
  const net = amount * (1 - (s.curveFeeBps + buyTaxBps) / 10_000);
  const k = s.virtualToken * s.virtualQuote;
  const left = k / (s.virtualQuote + net);
  const out = s.virtualToken - left;
  if (out < s.curveTokens) return { tokens: out, net, price: (s.virtualQuote + net) / left, clears: false };
  const end = s.virtualToken - s.curveTokens;
  return { tokens: s.curveTokens, net: k / end - s.virtualQuote, price: k / end / end, clears: true };
}

/** The pair's token a token has to gather to graduate. */
export const raiseOf = (s: Start | undefined, q: Quote): number =>
  s?.kind === "tax" ? (s.virtualToken * s.virtualQuote) / (s.virtualToken - s.curveTokens) - s.virtualQuote : q.graduateAt;

/** How far a first buy brings the token to graduation, 0..100. */
export const progressAfter = (s: Start, q: Quote, b: FirstBuy): number =>
  Math.min(100, s.kind === "tax" ? (b.tokens / s.curveTokens) * 100 : (b.net / q.graduateAt) * 100);

/** How large an image may be, and whether the server can store one at all. */
export const usePinning = () => useQuery({ queryKey: ["ipfs"], queryFn: () => apiGet<{ maxBytes: number; pinning: "filebase" | "inline" | "off" }>("/api/ipfs"), staleTime: 5 * 60_000 });

/** Stores the token's image; resolves with the address its metadata will carry. */
export async function storeImage(file: File): Promise<string> {
  const form = new FormData();
  form.append("file", file);
  const send = () => fetch("/api/ipfs/image", { method: "POST", body: form });
  // a dropped connection gets one more try
  const res = await send().catch(() => new Promise<Response>((ok, fail) => setTimeout(() => send().then(ok, fail), 1200)));
  const body = (await res.json().catch(() => ({}))) as { image?: string; error?: string; code?: string };
  if (!res.ok || !body.image) throw new ApiError(body.error ?? "upload failed", res.status, body.code);
  return body.image;
}

/** What POST /api/ipfs answers: where the metadata lives, and the address it was signed for. */
export interface Stored {
  metadataURI: string;
  token: string;
  signed: boolean;
  /** Our signature for the launch contract, where it asks for one. */
  permit?: LaunchPermit;
}

export interface LaunchAbout {
  kind: LaunchKind;
  creator: string;
  salt: Hex;
  pair: string;
  name: string;
  symbol: string;
  image: string;
  description: string;
  twitter: string;
  telegram: string;
  website: string;
  tax?: { buy: number; sell: number; dividend: number; creator: number; burn: number };
  issued: number;
  /** For the permit: the factory's number of the pair, and the wallet the fees go to when it is not the creator. */
  config?: number;
  feeTo?: string;
  /** A Quantum Launch: the vault of the creator's key, the same address as `feeTo`. */
  vault?: string;
}

/** How many listed tokens already use this ticker (30 means "30 or more"). */
export function useTickerTaken(symbol: string): number {
  const [q, setQ] = useState("");
  useEffect(() => {
    const id = setTimeout(() => setQ(symbol), 350);
    return () => clearTimeout(id);
  }, [symbol]);
  const { data, isPlaceholderData } = useTokens({ q: q || undefined, sort: "mcap", limit: 30 }, { enabled: !!q, refetchInterval: false, staleTime: 10_000 });
  if (!q || q !== symbol || isPlaceholderData) return 0;
  return (data ?? []).filter((tk) => cleanSymbol(tk.symbol).toUpperCase() === q).length;
}
