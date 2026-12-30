// What the factories' owner can change: the launch fees, the creators' share, and which pairs are open. Read from the
// chain at start and every few minutes.
import { CONTRACTS, PERMITS, QUANTUM, type Hex } from "../../src/config/contracts.ts";
import { factoryAbi, lockerAbi, taxFactoryAbi } from "../../src/lib/chain/abis.ts";
import { quantumKeysAbi } from "../../src/lib/pq/abi.ts";
import { client, inShort } from "./chain.ts";
import { FINGERPRINT } from "./quantum.ts";

export const settings = {
  /** OKB. */
  launchFee: 0,
  taxLaunchFee: 0,
  creatorShareBps: 6000,
  /** The platform's part of a dividend coin's fee. */
  protocolFeeBps: 2000,
  /** Pair token address -> open to new V3 coins. */
  v3Open: new Map<string, boolean>(),
  /** Pair tokens open to dividend coins. */
  taxOpen: new Set<string>(),
  /** Whether the factories take our signature: our key is on the list in X Layer, counts already and was not revoked.
   *  null until it is known. Matters only with PERMITS. */
  keyListed: null as boolean | null,
};

async function readKey() {
  if (!PERMITS) return;
  const head = await client.getBlock();
  const count = await client.readContract({ address: QUANTUM.keys as Hex, abi: quantumKeysAbi, functionName: "platformKeyCount" });
  const keys = await Promise.all(Array.from({ length: Number(count) }, (_, i) => client.readContract({ address: QUANTUM.keys as Hex, abi: quantumKeysAbi, functionName: "platformKey", args: [BigInt(i)] })));
  const ours = keys.find((k) => k.fingerprint === FINGERPRINT);
  const listed = !!ours && ours.fromBlock <= head.number && ours.fromTime <= head.timestamp && ours.revokedBlock === 0n;
  if (!listed && settings.keyListed !== false) console.error(`launches are off: the key ${FINGERPRINT} ${!ours ? "is not on the list" : ours.revokedBlock ? "was revoked" : `counts from ${new Date(Number(ours.fromTime) * 1000).toISOString()} on`} (${QUANTUM.keys})`);
  settings.keyListed = listed;
}

async function read() {
  const f = { address: CONTRACTS.factory, abi: factoryAbi } as const;
  const t = { address: CONTRACTS.taxFactory, abi: taxFactoryAbi } as const;
  const [fee, on, n, share, taxFee, protocol, tn, taxOn] = await Promise.all([
    client.readContract({ ...f, functionName: "launchFee" }),
    client.readContract({ ...f, functionName: "launchEnabled" }),
    client.readContract({ ...f, functionName: "launchConfigCount" }),
    client.readContract({ address: CONTRACTS.locker, abi: lockerAbi, functionName: "defaultCreatorShareBps" }),
    client.readContract({ ...t, functionName: "launchFee" }),
    client.readContract({ ...t, functionName: "protocolFeeBps" }),
    client.readContract({ ...t, functionName: "launchConfigCount" }),
    client.readContract({ ...t, functionName: "launchEnabled" }),
    readKey(),
  ]);
  const ids = (k: bigint) => Array.from({ length: Number(k) }, (_, i) => BigInt(i));
  const [v3, tax] = await Promise.all([
    Promise.all(ids(n).map((i) => client.readContract({ ...f, functionName: "getLaunchConfig", args: [i] }))),
    Promise.all(ids(tn).map((i) => client.readContract({ ...t, functionName: "getLaunchConfig", args: [i] }))),
  ]);
  settings.launchFee = Number(fee) / 1e18;
  settings.taxLaunchFee = Number(taxFee) / 1e18;
  settings.creatorShareBps = share;
  settings.protocolFeeBps = protocol;
  settings.v3Open = new Map(v3.map((c) => [c.pairToken.toLowerCase(), on && c.enabled]));
  settings.taxOpen = new Set(tax.filter((c) => taxOn && c.enabled).map((c) => c.pairToken.toLowerCase()));
}

export function startSettings() {
  let failing = false;
  const loop = async () => {
    let wait = 5 * 60_000;
    try {
      await read();
      // a key just put on the list should not have to wait for minutes
      if (settings.keyListed === false) wait = 20_000;
      failing = false;
    } catch (e) {
      if (!failing) console.error("factory settings:", inShort(e));
      failing = true;
      wait = 10_000;
    }
    setTimeout(loop, wait).unref();
  };
  void loop();
}
