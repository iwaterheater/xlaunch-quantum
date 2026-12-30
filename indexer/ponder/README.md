# XLaunch Ponder indexer

Ponder indexer for XLaunch on X Layer mainnet (chain ID `196`, RPC `https://rpc.xlayer.tech`). It exposes the GraphQL API used by the Next.js frontend.

## What it indexes

The indexer tracks direct V3 launches from the XLaunch factory:

- `TokenDeployed` and `TokenLaunched` create token and pool records.
- Uniswap V3 `Swap` events create trades, prices, and candles.
- ERC-20 `Transfer` events maintain holder balances.
- Locker events maintain fee recipients and fee claims.

The current X Layer deployment is V3-only. The legacy bonding-curve/EventBus pipeline is disabled by default.

## Pair tokens: what the `…Eth` / `…Wei` fields actually hold

Launches are not all quoted against the chain's native currency any more. The factory carries one `LaunchConfig` per pair token: WOKB for a native launch, and the Backed Finance **ERC4626 wrappers** of tokenized stocks (`wNVDAx`, `wTSLAx`, `wSPYx`, …) for the rest. The raw xStocks rebase and must never be wired as a pair token; only the wrappers are.

Every GraphQL field named for ETH or wei is therefore denominated in **the pool's own quote token**, in that token's smallest unit — not in OKB:

| Field | Means |
| --- | --- |
| `Token.realEthReserves` | quote-token reserves in the pool |
| `Token.lastPriceWeiPerToken` | quote-token units per 1e18 meme tokens |
| `Trade.ethAmount`, `Trade.priceAfterWei`, `Trade.feeWei` | quote-token amounts |
| `Candle.open/high/low/close`, `Candle.volumeEth` | quote-token amounts |
| `FeeClaim.amount` | quote-token amount |
| `Graduation.ethInLP` | quote-token amount (curve pipeline only, so native today) |

The names are **not** renamed: the frontend and `dex-sync` query them by name. Read `Token.pairToken` (and `Token.pairTokenSymbol`) before rendering any of them, and never compare these numbers across two tokens quoted on different pairs.

`Token.pairTokenSymbol` / `Token.pairTokenDecimals` are read on chain once per pair token (`cache: "immutable"`, plus a process-lifetime memo) rather than hardcoded, so enabling a new `LaunchConfig` needs no indexer redeploy. All 16 pairs seeded today are 18-decimals, which is what makes "divide by 1e18 for whole units" true; the indexer logs a loud one-time warning if a pair token reports anything else.

### Graduation is per pair

`src/index.ts` holds `GRADUATION_PAIR_UNITS`, a table of whole pair-token units keyed by lowercase pair-token address (110 WOKB, 45 wNVDAx, 30 wTSLAx, …), each ≈ $10,000 as of the 2026-08-07 snapshot. There is no on-chain oracle behind these numbers — they are price-derived and go stale as OKB and the underlying stocks move; the owner retunes them by hand alongside the on-chain `initialTick` via `updateLaunchConfig`.

A pair token missing from the table falls back to a documented default (25 whole units) and logs once; it never crashes the indexer.

The same table is mirrored in **`web/lib/config.ts`** (progress bar) and authored in **`contracts/script/Deploy.s.sol` `_pairSeeds`** (alongside the tick each row was tuned with). All three must move together.

## Run locally

```bash
npm install
cp .env.example .env.local
npm run dev
```

The GraphQL endpoint is available at:

```text
http://localhost:42069/graphql
```

PGlite is used by default, so a separate PostgreSQL instance is not required for local development.

## Environment

After deploying the XLaunch contracts, set:

```dotenv
PONDER_RPC_URL_196=https://rpc.xlayer.tech
FACTORY_ADDRESS=<XLaunch factory address>
LOCKER_ADDRESS=<XLaunch locker address>
FACTORY_START_BLOCK=<deployment block>
LOCKER_START_BLOCK=<deployment block>
EVENT_BUS_ADDRESS=0x0000000000000000000000000000000000000000
EVENT_BUS_START_BLOCK=0
```

Starting from the deployment block avoids scanning the entire X Layer chain.

`WETH9` is optional and defaults to WOKB (`0xe538905cf8410324e03A5A23C1c177a474D59b2b`). Set it only if the contracts were deployed with the same override — it keys the native row of the graduation table, and a mismatch would send native launches down the unknown-pair fallback.

## Useful commands

- `npm run dev` — development server with hot reload.
- `npm run start` — production indexer.
- `npm run serve` — serve an already-synced database.
- `npm run codegen` — regenerate Ponder types.
- `npm run typecheck` — TypeScript validation.
