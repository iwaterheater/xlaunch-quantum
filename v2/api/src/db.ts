// SQLite (node:sqlite): one file in DATA_DIR. What the chain knows is a copy of the Ponder indexer's data (sync.ts)
// and can be rebuilt; profiles, follows, notes, calls and votes live only here.
//
// Amounts are floats in whole tokens. "eth" columns are in OKB: for a coin on another pair, the pair's amount at that
// pair's OKB rate when it was stored, so volumes and PnL add up across pairs. The *_native columns keep the same
// amount in whole tokens of the pair, which is what people pay in.
import { mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { CONFIG } from "./config.ts";

for (const d of [CONFIG.dataDir, CONFIG.uploadDir, CONFIG.imageDir]) mkdirSync(d, { recursive: true });

export const db = new DatabaseSync(`${CONFIG.dataDir}/xlaunch.db`);
db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = OFF;");

db.exec(`
CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS tokens (
  address TEXT PRIMARY KEY,
  -- 'v3': in its Uniswap V3 pool from the first block. 'tax': a dividend coin, a curve and then a Uniswap V2 pair.
  kind TEXT NOT NULL,
  creator TEXT NOT NULL,
  -- who the creator's share of the fees goes to: the creator, or whoever took the coin over
  recipient TEXT NOT NULL,
  name TEXT NOT NULL,
  symbol TEXT NOT NULL,
  -- the pair token's address
  quote TEXT NOT NULL,
  pool TEXT NOT NULL DEFAULT '',
  curve TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  created_block INTEGER NOT NULL,
  tx_hash TEXT NOT NULL,

  -- from the metadata the launch points at (meta.ts)
  metadata_uri TEXT NOT NULL DEFAULT '',
  meta_state INTEGER NOT NULL DEFAULT 0,
  meta_tries INTEGER NOT NULL DEFAULT 0,
  meta_next INTEGER NOT NULL DEFAULT 0,
  image TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  twitter TEXT NOT NULL DEFAULT '',
  telegram TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  -- the post-quantum signatures on that metadata (quantum.ts): -1 found, not checked yet; 0 none that hold; 1 the
  -- launchpad's; 2 the launchpad's and the creator's own
  quantum INTEGER NOT NULL DEFAULT 0,
  -- a Quantum Launch: the vault of the creator's key, which both signatures name for the creator's fees
  vault TEXT NOT NULL DEFAULT '',

  -- read once from the contracts (0 = not read yet)
  facts INTEGER NOT NULL DEFAULT 0,
  position_id TEXT NOT NULL DEFAULT '',
  locker TEXT NOT NULL DEFAULT '',
  creator_share_bps INTEGER NOT NULL DEFAULT 0,
  buy_tax_bps INTEGER NOT NULL DEFAULT 0,
  sell_tax_bps INTEGER NOT NULL DEFAULT 0,
  dividend_bps INTEGER NOT NULL DEFAULT 0,
  creator_bps INTEGER NOT NULL DEFAULT 0,
  burn_bps INTEGER NOT NULL DEFAULT 0,
  curve_fee_bps INTEGER NOT NULL DEFAULT 0,
  distributor TEXT NOT NULL DEFAULT '',
  curve_tokens REAL NOT NULL DEFAULT 0,

  graduated INTEGER NOT NULL DEFAULT 0,
  graduated_at INTEGER,
  progress REAL NOT NULL DEFAULT 0,
  price REAL NOT NULL DEFAULT 0,
  price_native REAL NOT NULL DEFAULT 0,
  initial_price REAL NOT NULL DEFAULT 0,
  initial_price_native REAL NOT NULL DEFAULT 0,
  raised REAL NOT NULL DEFAULT 0,
  raised_native REAL NOT NULL DEFAULT 0,
  raise_target REAL NOT NULL DEFAULT 0,
  raise_target_native REAL NOT NULL DEFAULT 0,
  tokens_left REAL NOT NULL DEFAULT 0,
  -- what the pool holds: the pair side and the coin side
  dex_eth REAL,
  dex_quote_native REAL,
  dex_token REAL,
  last_trade_at INTEGER NOT NULL DEFAULT 0,
  burned REAL NOT NULL DEFAULT 0,
  creator_fees REAL NOT NULL DEFAULT 0,
  creator_fees_native REAL NOT NULL DEFAULT 0,
  protocol_fees REAL NOT NULL DEFAULT 0,
  rewards_paid REAL NOT NULL DEFAULT 0,
  rewards_paid_native REAL NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  dirty INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS tokens_creator ON tokens (creator);
CREATE INDEX IF NOT EXISTS tokens_recipient ON tokens (recipient);
CREATE INDEX IF NOT EXISTS tokens_created ON tokens (created_at);

CREATE TABLE IF NOT EXISTS trades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL,
  trader TEXT NOT NULL,
  is_buy INTEGER NOT NULL,
  eth REAL NOT NULL,
  eth_native REAL NOT NULL,
  amount REAL NOT NULL,
  price REAL NOT NULL,
  price_native REAL NOT NULL,
  fee REAL NOT NULL,
  -- 'curve' or 'pool'
  source TEXT NOT NULL,
  tx_hash TEXT NOT NULL,
  log_index INTEGER NOT NULL,
  block INTEGER NOT NULL,
  ts INTEGER NOT NULL,
  UNIQUE (tx_hash, log_index)
);
CREATE INDEX IF NOT EXISTS trades_token ON trades (token, id);
CREATE INDEX IF NOT EXISTS trades_trader ON trades (trader, id);
CREATE INDEX IF NOT EXISTS trades_ts ON trades (ts);

CREATE TABLE IF NOT EXISTS balances (
  token TEXT NOT NULL,
  holder TEXT NOT NULL,
  raw TEXT NOT NULL,
  balance REAL NOT NULL,
  PRIMARY KEY (token, holder)
);
CREATE INDEX IF NOT EXISTS balances_holder ON balances (holder);

-- One fee collection of a V3 coin: what went to the creator's side, to the protocol, and how many coins were burned.
CREATE TABLE IF NOT EXISTS fee_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL,
  recipient TEXT NOT NULL,
  creator_quote REAL NOT NULL,
  creator_native REAL NOT NULL,
  protocol_quote REAL NOT NULL,
  protocol_native REAL NOT NULL,
  -- coins this collection burned; NULL until its receipt is read (burns.ts)
  burned REAL,
  quote TEXT NOT NULL,
  tx_hash TEXT NOT NULL,
  log_index INTEGER NOT NULL,
  block INTEGER NOT NULL,
  ts INTEGER NOT NULL,
  UNIQUE (tx_hash, log_index)
);
CREATE INDEX IF NOT EXISTS fee_events_token ON fee_events (token, id);
CREATE INDEX IF NOT EXISTS fee_events_recipient ON fee_events (recipient, ts);

CREATE TABLE IF NOT EXISTS profiles (
  address TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  avatar TEXT NOT NULL DEFAULT '',
  banner TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
-- Public keys (base64) the launchpad has signed launches with, by fingerprint; the one without an end signs now.
CREATE TABLE IF NOT EXISTS pq_keys (fingerprint TEXT PRIMARY KEY, public_key TEXT NOT NULL, since INTEGER NOT NULL, until INTEGER);
-- People's own quantum keys, one at a time per wallet (quantum.ts). Rows stay after a key's end: they are its history.
CREATE TABLE IF NOT EXISTS user_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  address TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  public_key TEXT NOT NULL,
  bound_at INTEGER NOT NULL,
  -- when it goes if the key doesn't object: the wallet asked for it without the key
  release_at INTEGER,
  ended_at INTEGER,
  -- the key before it signed for this one
  handover INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS user_keys_address ON user_keys (address, id);
CREATE TABLE IF NOT EXISTS nonces (nonce TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, address TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS follows (follower TEXT NOT NULL, followee TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (follower, followee));
CREATE TABLE IF NOT EXISTS notes (owner TEXT NOT NULL, target TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY (owner, target));
`);

// Columns added after the first version: a database made before them gets them here.
const columns = (table: string) => new Set((db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as { name: string }[]).map((c) => c.name));
if (!columns("tokens").has("quantum")) db.exec("ALTER TABLE tokens ADD COLUMN quantum INTEGER NOT NULL DEFAULT 0");
if (!columns("tokens").has("vault")) db.exec("ALTER TABLE tokens ADD COLUMN vault TEXT NOT NULL DEFAULT ''");

type Row = Record<string, unknown>;
const cache = new Map<string, ReturnType<DatabaseSync["prepare"]>>();
const stmt = (sql: string) => {
  let s = cache.get(sql);
  if (!s) {
    s = db.prepare(sql);
    cache.set(sql, s);
  }
  return s;
};
type Param = null | number | bigint | string;
export const all = <T = Row>(sql: string, ...p: Param[]) => stmt(sql).all(...p) as T[];
export const get = <T = Row>(sql: string, ...p: Param[]) => stmt(sql).get(...p) as T | undefined;
export const run = (sql: string, ...p: Param[]) => stmt(sql).run(...p);

export function tx<T>(fn: () => T): T {
  db.exec("BEGIN");
  try {
    const r = fn();
    db.exec("COMMIT");
    return r;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export const getState = (key: string) => get<{ value: string }>("SELECT value FROM state WHERE key = ?", key)?.value;
export const setState = (key: string, value: string | number) =>
  run("INSERT INTO state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", key, String(value));
