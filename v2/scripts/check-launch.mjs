// Checks a launch from the outside: who signed it, and where the creator's fees go.
//
//   npm ci                                                        (once, in v2/)
//   node scripts/check-launch.mjs <token>
//   node scripts/check-launch.mjs <token> --tx <hash> [--tx <hash>]    and what these transactions did to the vault
//
// It asks X Layer's public node and IPFS, never xlaunch.fun, and it shares no code with the website: the rules are written
// again here from QUANTUM-LAUNCH.md. If the two ever disagree about a token, one of them is wrong.
//
// Exit code: 0 a Quantum Launch, everything holds; 3 signed, but not a Quantum Launch; 1 something is wrong or unsigned;
// 2 the check could not be finished.
import { createHash } from "node:crypto";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { concatHex, createPublicClient, decodeEventLog, formatEther, http, keccak256, parseAbi, toHex } from "viem";

const RPC = process.env.RPC_URL ?? "https://rpc.xlayer.tech";
const GATEWAYS = (process.env.IPFS_GATEWAYS ?? "https://ipfs.filebase.io/ipfs/,https://ipfs.io/ipfs/").split(",");
const POOLS = "0xde016df17d0943dbaca477e05b3e93885146bbd3";
const DIVIDENDS = "0xfbe0491af7fcfd346d3220fc6eb3d5ad11a59781";
const KEYS = "0xe35171c92d11871fe791535feb7e3a9e4ddcfc36";
const VAULTS = "0x5f774371847779910d3381e3080d7f3e0f7d235d";
const VERIFIER = "0x786c617965720000000000000000000000000100";
const CHAIN = 196;

const abi = parseAbi([
  "struct Pool { address deployer; address pool; address pairToken; uint256 positionId; uint256 launchConfigId; uint256 dexId; }",
  "struct Key { uint256 index; bytes32 fingerprint; uint256 fromBlock; uint256 revokedBlock; bool handover; uint256 fromTime; bytes publicKey; }",
  "function isXLaunchToken(address token) view returns (bool)",
  "function getLaunchedToken(address token) view returns (Pool)",
  "function LOCKER() view returns (address)",
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function metadataURI() view returns (string)",
  "function buyTaxBps() view returns (uint16)",
  "function sellTaxBps() view returns (uint16)",
  "function dividendBps() view returns (uint16)",
  "function creatorBps() view returns (uint16)",
  "function burnBps() view returns (uint16)",
  "function rewardRecipient(uint256 tokenId) view returns (address)",
  "function platformKeyByFingerprint(bytes32 fingerprint) view returns (Key)",
  "function VAULT() view returns (address)",
  "function vaultOf(bytes32 keyHash) view returns (address vault, bool deployed)",
  "function keyHash() view returns (bytes32)",
  "function nonce() view returns (uint256)",
  "function guardian() view returns (address)",
  "event FeesCollected(uint256 indexed tokenId, address indexed meme, uint256 totalPair, uint256 totalMeme, uint256 creatorPair, uint256 burnedMeme)",
  "event VaultCreated(address indexed vault, bytes32 indexed keyHash)",
  "event Executed(uint256 indexed nonce, address indexed submitter, bytes32 digest, uint256 calls)",
]);
// the same call answers with other fields for a dividend token
const dividendAbi = parseAbi([
  "struct Dividend { address creator; address curve; address pairToken; address distributor; address pair; uint256 launchConfigId; }",
  "function getLaunchedToken(address token) view returns (Dividend)",
]);

const chain = createPublicClient({ transport: http(RPC, { retryCount: 3, timeout: 20_000 }) });
const ask = (address, functionName, args = [], a = abi) => chain.readContract({ address, abi: a, functionName, args });

let bad = 0;
const line = (mark, text) => console.log(`${mark}  ${text}`);
const check = (ok, yes, no) => (line(ok ? "ok  " : "BAD ", ok ? yes : no), ok || bad++, ok);
const note = (text) => line("    ", text);
const finish = (code, text) => (console.log(`\n${text}`), process.exit(code));

// -------------------------------------------------------------------------------------------------- the pieces

/** The SHA-256 an "ipfs://bafkrei…" link stands for: such a link is the hash of the file itself. */
function hashInLink(cid) {
  if (!/^b[a-z2-7]{58}$/.test(cid)) return null;
  let bits = "";
  for (const c of cid.slice(1)) bits += "abcdefghijklmnopqrstuvwxyz234567".indexOf(c).toString(2).padStart(5, "0");
  const b = Buffer.from(bits.match(/.{8}/g).map((x) => parseInt(x, 2)));
  return b.subarray(0, 4).toString("hex") === "01551220" ? b.subarray(4).toString("hex") : null;
}

async function readFile(uri) {
  if (uri.startsWith("data:")) {
    const at = uri.indexOf(",");
    return { body: uri.slice(0, at).includes(";base64") ? Buffer.from(uri.slice(at + 1), "base64") : Buffer.from(decodeURIComponent(uri.slice(at + 1))), sealed: true };
  }
  const cid = /^ipfs:\/\/([A-Za-z0-9]+)$/.exec(uri)?.[1];
  if (!cid) return { body: null, sealed: false };
  const want = hashInLink(cid);
  let got = null;
  for (const g of GATEWAYS) {
    const r = await fetch(g + cid, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (!r?.ok) continue;
    got = Buffer.from(await r.arrayBuffer());
    if (want && createHash("sha256").update(got).digest("hex") === want) return { body: got, sealed: true };
  }
  if (!got) throw new Error("no IPFS gateway handed over the token's file");
  return { body: got, sealed: false };
}

const bytes = (s, size) => {
  if (typeof s !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) return null;
  const b = Buffer.from(s, "base64");
  return b.length === size ? new Uint8Array(b) : null;
};
const pair = (q) => {
  const key = bytes(q?.key, 1952);
  const sig = bytes(q?.sig, 3309);
  return key && sig ? { key, sig, id: keccak256(key) } : null;
};

/** The text both signatures cover, written anew. */
const permit = (t, m, block, creatorKey) =>
  [
    "XLaunch launch permit v1",
    `chain: ${CHAIN}`,
    `token: ${t.token}`,
    `creator: ${t.creator}`,
    `type: ${t.tax ? "dividend" : "pool"}`,
    `pair: ${t.pair}`,
    ...[["name", t.name], ["ticker", t.symbol], ["image", m.image], ["description", m.description], ["x", m.twitter], ["telegram", m.telegram], ["website", m.website]].map(
      ([k, v]) => `${k}: ${JSON.stringify(typeof v === "string" ? v : "")}`,
    ),
    ...(t.tax ? [`buy tax bps: ${t.tax[0]}`, `sell tax bps: ${t.tax[1]}`, `split bps: holders ${t.tax[2]}, creator ${t.tax[3]}, burn ${t.tax[4]}`] : []),
    `creator key: ${creatorKey ?? "none"}`,
    ...(block.vault ? [`creator fees to vault: ${block.vault}`] : []),
    `issued: ${new Date(block.issued * 1000).toISOString()}`,
  ].join("\n");

/** Asked twice: computed here, and by X Layer's built-in verifier. */
async function signed(p, text) {
  const msg = new TextEncoder().encode(text);
  let here = false;
  try {
    here = ml_dsa65.verify(p.sig, msg, p.key);
  } catch {
    // not a signature at all
  }
  const { data } = await chain.call({ to: VERIFIER, data: concatHex([toHex(p.key), toHex(p.sig), toHex(msg)]) });
  if (data?.length !== 66) throw new Error("this node has no ML-DSA-65 verifier");
  const there = BigInt(data) === 1n;
  if (here !== there) throw new Error(`the two verifiers disagree: ${here} here, ${there} on X Layer`);
  return here;
}

/** A vault's address: CREATE2 of a minimal proxy, with the key's fingerprint as salt. */
const vaultFor = (id, code) =>
  `0x${keccak256(concatHex(["0xff", VAULTS, id, keccak256(concatHex(["0x3d602d80600a3d3981f3363d3d373d3d3d363d73", code, "0x5af43d82803e903d91602b57fd5bf3"]))])).slice(26)}`;

// -------------------------------------------------------------------------------------------------- the check

async function main() {
  const args = process.argv.slice(2);
  const txs = args.flatMap((x, i) => (x === "--tx" ? [args[i + 1]] : []));
  const token = args[0]?.toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(token ?? "") || txs.some((x) => !/^0x[0-9a-fA-F]{64}$/.test(x ?? ""))) finish(2, "usage: node scripts/check-launch.mjs <token> [--tx <hash>]");

  const [isPool, isDividend] = await Promise.all([ask(POOLS, "isXLaunchToken", [token]), ask(DIVIDENDS, "isXLaunchToken", [token])]);
  if (!check(isPool || isDividend, `launched by XLaunch's ${isPool ? "pool" : "dividend"} factory`, "not made by XLaunch's signed factories")) finish(1, "Not an XLaunch token of the signed factories.");
  const factory = isPool ? POOLS : DIVIDENDS;
  const [name, symbol, uri, made, tax] = await Promise.all([
    ask(token, "name"),
    ask(token, "symbol"),
    ask(token, "metadataURI"),
    ask(factory, "getLaunchedToken", [token], isPool ? abi : dividendAbi),
    isPool ? null : Promise.all(["buyTaxBps", "sellTaxBps", "dividendBps", "creatorBps", "burnBps"].map((f) => ask(token, f))),
  ]);
  const t = { token, name, symbol, tax, creator: (made.deployer ?? made.creator).toLowerCase(), pair: made.pairToken.toLowerCase() };
  note(`${JSON.stringify(symbol)}, creator ${t.creator}`);

  const file = await readFile(uri);
  check(file.sealed, "its file is the one the contract names", "its file does not match the link in the contract");
  let meta = null;
  try {
    meta = JSON.parse(file.body?.toString("utf8") ?? "");
  } catch {
    // no JSON, so nothing in it can be a signature
  }
  const q = meta?.quantum;
  const ours = pair(q?.platform);
  if (!check(q?.v === 1 && q.alg === "ML-DSA-65" && Number.isInteger(q.issued) && ours, "it carries ML-DSA-65 signatures", "no signature this version can read")) finish(1, "Not signed.");
  const own = q.creator === undefined ? null : pair(q.creator);
  if (q.creator !== undefined && !own) check(false, "", "the creator's signature is unreadable");
  const text = permit(t, meta, q, own?.id);

  check(await signed(ours, text), "XLaunch's signature fits (here and on X Layer)", "XLaunch's signature does not fit this token");
  const known = await ask(KEYS, "platformKeyByFingerprint", [ours.id]).catch((e) => {
    if (/revert/i.test(e.shortMessage ?? e.message)) return null;
    throw e;
  });
  check(known?.fingerprint === ours.id, "and its key is on XLaunch's public list", "but its key is not on XLaunch's list");
  if (own) check(await signed(own, text), "the creator's signature fits (here and on X Layer)", "the creator's signature does not fit this token");
  else note("the creator did not sign with a quantum key");

  let vault = null;
  if (q.vault !== undefined) {
    const code = own && (await ask(VAULTS, "VAULT")).toLowerCase();
    const [of, live] = own ? await ask(VAULTS, "vaultOf", [own.id]) : ["", false];
    const right = own && q.vault === vaultFor(own.id, code) && q.vault === of.toLowerCase();
    check(right, `the vault ${q.vault} follows from the creator's key`, `the vault ${q.vault} is not the one of the creator's key`);
    if (isPool) {
      const to = (await ask(await ask(POOLS, "LOCKER"), "rewardRecipient", [made.positionId])).toLowerCase();
      check(to === q.vault, "the creator's share of the fees goes to that vault", `the creator's share of the fees goes to ${to}, not to the vault`);
    } else check(false, "", "a dividend token has no vault for its fees");
    if (right) {
      vault = q.vault;
      const balance = formatEther(await chain.getBalance({ address: vault }));
      if (live) {
        const [k, n, g] = await Promise.all([ask(vault, "keyHash"), ask(vault, "nonce"), ask(vault, "guardian")]);
        note(`the vault is open: ${n} signed order${n === 1n ? "" : "s"} carried out, ${balance} OKB inside, guardian ${BigInt(g) ? g.toLowerCase() : "none"}`);
        if (k !== own.id) note("it has moved to another key since the launch");
      } else note(`the vault has not been opened yet, ${balance} OKB inside`);
    }
  }

  // what single transactions did: a claim into the vault, an order out of it
  for (const hash of txs) {
    const r = await chain.getTransactionReceipt({ hash });
    note(`transaction ${hash}: ${r.status}, block ${r.blockNumber}`);
    const locker = isPool ? (await ask(POOLS, "LOCKER")).toLowerCase() : "";
    let seen = 0;
    for (const log of r.logs) {
      let e;
      try {
        e = decodeEventLog({ abi, data: log.data, topics: log.topics });
      } catch {
        continue;
      }
      const at = log.address.toLowerCase();
      if (e.eventName === "FeesCollected" && at === locker && e.args.tokenId === made.positionId) seen++, note(`  fees claimed: ${formatEther(e.args.creatorPair)} of the pair token is the creator's share`);
      if (e.eventName === "VaultCreated" && at === VAULTS && e.args.vault.toLowerCase() === vault) seen++, note("  the vault's contract was created");
      if (e.eventName === "Executed" && at === vault) seen++, note(`  signed order number ${e.args.nonce} carried out, sent by ${e.args.submitter.toLowerCase()}`);
    }
    if (vault) {
      // the node keeps balances of recent blocks only
      const [before, after] = await Promise.all([r.blockNumber - 1n, r.blockNumber].map((blockNumber) => chain.getBalance({ address: vault, blockNumber }).catch(() => null)));
      if (before !== null && after !== null) note(`  vault: ${formatEther(before)} OKB before the block, ${formatEther(after)} after it`);
    }
    check(r.status === "success" && seen > 0, "  it is about this token", "  it failed, or did nothing with this token or its vault");
  }

  if (bad) finish(1, "Something is wrong with this token, see above.");
  finish(vault ? 0 : 3, vault ? "A Quantum Launch: signed by both, and the creator's fees go to the vault of the creator's key." : `Signed by ${own ? "XLaunch and the creator" : "XLaunch"}. Not a Quantum Launch: the fees go to an ordinary wallet.`);
}

main().catch((e) => finish(2, `Could not finish the check: ${e.shortMessage ?? e.message}`));
