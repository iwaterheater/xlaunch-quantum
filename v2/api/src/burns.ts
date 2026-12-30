// How many coins each fee claim burned. The indexer keeps a claim's money and only the running total of the burn, so
// the amount of one claim is read from its own receipt: the coin's transfers to the burn address. Done in the
// background, newest first; a mined receipt never changes, so each is read once.
import { parseAbiItem, parseEventLogs, type Hex } from "viem";
import { DEAD } from "../../src/config/contracts.ts";
import { client } from "./chain.ts";
import { all, run } from "./db.ts";

const transfer = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");

const listeners: ((token: string) => void)[] = [];
export const onBurn = (l: (token: string) => void) => listeners.push(l);

async function read(hash: string) {
  const receipt = await client.getTransactionReceipt({ hash: hash as Hex });
  const logs = parseEventLogs({ abi: [transfer], logs: receipt.logs, strict: true });
  const burned = new Map<string, number>();
  for (const l of logs)
    if (l.args.to.toLowerCase() === DEAD) burned.set(l.address.toLowerCase(), (burned.get(l.address.toLowerCase()) ?? 0) + Number(l.args.value) / 1e18);
  // One transaction can collect for many coins, each with a row of its own.
  for (const { token } of all<{ token: string }>("SELECT DISTINCT token FROM fee_events WHERE tx_hash = ?", hash)) {
    run("UPDATE fee_events SET burned = ? WHERE tx_hash = ? AND token = ?", burned.get(token) ?? 0, hash, token);
    if (burned.has(token)) for (const l of listeners) l(token);
  }
}

export function startBurns() {
  const loop = async () => {
    const due = all<{ tx_hash: string }>("SELECT tx_hash FROM fee_events WHERE burned IS NULL GROUP BY tx_hash ORDER BY MAX(id) DESC LIMIT 4");
    const res = await Promise.allSettled(due.map((d) => read(d.tx_hash)));
    setTimeout(loop, res.some((r) => r.status === "rejected") ? 15_000 : due.length ? 700 : 5_000);
  };
  void loop();
}
