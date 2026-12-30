// The tokens a coin can trade against: its pair. OKB (wrapped), USDC, or one of fifteen tokenized stocks. Shared by
// the site and the API (api/src imports it), so it reads no environment.
//
// `configId` is the pair's launch config in the V3 factory (the dividend factory numbers its own differently: it is
// read from the chain and matched by address). `startTick` is where a new coin's pool opens, `graduateAt` how many
// whole pair tokens the pool holds when the coin counts as graduated: both mirror contracts/script/Deploy.s.sol and
// the indexer's GRADUATION_PAIR_UNITS, and all three are changed together.
import { CONTRACTS, type Hex } from "./contracts";

export interface Quote {
  /** As the token calls itself, but the native pair reads OKB: that is what people pay with. */
  symbol: string;
  /** The short name for badges: OKB, USDC, NVDA. */
  ticker: string;
  /** The company or the coin: NVIDIA, USD Coin. */
  name: string;
  /** Lowercase. */
  address: Hex;
  decimals: number;
  /** Path under the site's public folder. */
  logo: string;
  configId: number;
  startTick: number;
  graduateAt: number;
  kind: "native" | "stable" | "stock";
}

const stock = (configId: number, ticker: string, name: string, address: Hex, startTick: number, graduateAt: number): Quote => ({
  symbol: `w${ticker}x`,
  ticker,
  name,
  address,
  decimals: 18,
  logo: `/pairs/w${ticker.toLowerCase()}x.png`,
  configId,
  startTick,
  graduateAt,
  kind: "stock",
});

/** OKB: the native pair, and the first one everywhere. */
export const NATIVE_QUOTE: Quote = {
  symbol: "OKB",
  ticker: "OKB",
  name: "OKB",
  address: CONTRACTS.wokb,
  decimals: 18,
  logo: "/pairs/wokb.png",
  configId: 0,
  startTick: -172_000,
  graduateAt: 110,
  kind: "native",
};

export const QUOTES: readonly Quote[] = [
  NATIVE_QUOTE,
  {
    symbol: "USDC",
    ticker: "USDC",
    name: "USD Coin",
    address: CONTRACTS.usdc,
    decimals: 6,
    logo: "/pairs/usdc.png",
    configId: 16,
    startTick: -403_400,
    graduateAt: 10_000,
    kind: "stable",
  },
  stock(1, "NVDA", "NVIDIA", "0xa8ddb5cd96b5222afe198316e9a57caa642850d5", -181_000, 45),
  stock(2, "SPCX", "SpaceX", "0x8e2eed8b8b5e13ea7bf38e50d7821d2c57309072", -174_600, 77),
  stock(3, "TSLA", "Tesla", "0xc3fdbe3a68ee5de461d30415a8165cf9aefe1171", -184_800, 30),
  stock(4, "SPY", "S&P 500", "0xe7e553cd128f0011777323a0b44a7b96ea1cb540", -193_600, 13),
  stock(5, "CRCL", "Circle", "0xb11134f14d5b94db60d4599dfdc3bf1bba2150e8", -168_600, 150),
  stock(6, "MSTR", "Strategy", "0x30987adf0b11dc698438a99ba04ec3a1ab2c7eab", -173_000, 99),
  stock(7, "COIN", "Coinbase", "0x44c7ed7ffdf8465c9d27f60aec845eed3d49d56e", -177_000, 66),
  stock(8, "AAPL", "Apple", "0x943bf64d566c32a2bcd41ac92fb63c111cc9de8f", -184_600, 32),
  stock(9, "META", "Meta", "0xe840946ffebcd66b7c4e95095effafadfa0d0e56", -191_000, 17),
  stock(10, "GOOGL", "Alphabet", "0xf8c5308f80e459bb53d9ebe689854d9cbb2caa6f", -186_000, 28),
  stock(11, "AMZN", "Amazon", "0x910cabde3eba7fc1ce64fd14bd680b9f60fa0f90", -183_200, 36),
  stock(12, "MSFT", "Microsoft", "0x166fbe68274b6a47e025f4ba17388c539f1fa1d0", -189_400, 20),
  stock(13, "HOOD", "Robinhood", "0x59801175a9b2248f9bf4ba7f82e17045c4672ec8", -172_400, 105),
  stock(14, "PLTR", "Palantir", "0x4a2df09536f62341c9f946427d16414c04e21342", -177_800, 59),
  stock(15, "GLD", "Gold", "0x735f1509bff25e27cd442b9bfb231324648ead9b", -187_000, 25),
];

const byAddress = new Map(QUOTES.map((q) => [q.address as string, q]));

/** The pair whose token is `address`, or undefined if it isn't one we know. */
export const findQuote = (address: string | null | undefined): Quote | undefined => (address ? byAddress.get(address.toLowerCase()) : undefined);

/** The same, falling back to OKB. */
export const quoteOr = (address: string | null | undefined): Quote => findQuote(address) ?? NATIVE_QUOTE;
