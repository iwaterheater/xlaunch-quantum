// Prepares the transaction that lists the key this server signs launches with in XLaunchQuantumKeys, the registry on
// X Layer. The registry's owner sends it from their own wallet; nothing is sent from here.
//
//   node dist/platform-key.mjs 0xREGISTRY            says what would happen and writes the data to a file
//   docker compose exec web node api/dist/platform-key.mjs 0xREGISTRY > publish.txt      the same on the server
//
// The key signs for itself (the registry refuses a mistyped one), and the call is tried on X Layer first.
//
// When a key takes over from another, put the old one's 32 bytes in PQ_SEED_PREVIOUS for this one command: it signs for the
// new one, which then counts at once. Without that a new key counts only after a week.
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { encodeFunctionData, hexToBytes, isAddress, parseAbi, toHex, type Hex } from "viem";
import { fingerprintOf } from "../../src/lib/pq/statement.ts";
import { client } from "./chain.ts";
import { platformSeed } from "./seed.ts";

const abi = parseAbi([
  "function owner() view returns (address)",
  "function platformKeyCount() view returns (uint256)",
  "function platformKeyDigest(uint256 index, bytes32 fingerprint) view returns (bytes32)",
  "function publishPlatformKey(bytes pk, bytes sig, uint256 voucher, bytes voucherSig) returns (uint256 index)",
  "struct PlatformKeyInfo { uint256 index; bytes32 fingerprint; uint256 fromBlock; uint256 revokedBlock; bool handover; uint256 fromTime; bytes publicKey; }",
  "function platformKeyByFingerprint(bytes32 fingerprint) view returns (PlatformKeyInfo)",
]);

async function main() {
  const address = process.argv[2] as Hex;
  if (!isAddress(address ?? "", { strict: false })) throw new Error("say which registry: node dist/platform-key.mjs 0x…");
  const { publicKey, secretKey } = ml_dsa65.keygen(platformSeed(false));
  const fingerprint = fingerprintOf(publicKey);
  const [owner, count] = await Promise.all([client.readContract({ address, abi, functionName: "owner" }), client.readContract({ address, abi, functionName: "platformKeyCount" })]);
  const digest = await client.readContract({ address, abi, functionName: "platformKeyDigest", args: [count, fingerprint] });
  const before = (process.env.PQ_SEED_PREVIOUS ?? "").trim().replace(/^0x/, "");
  if (before && !/^[0-9a-f]{64}$/i.test(before)) throw new Error("PQ_SEED_PREVIOUS has to be 32 bytes in hex");
  const sign = (key: Uint8Array) => toHex(ml_dsa65.sign(hexToBytes(digest), key));
  // any key on the list that is in service may sign for the new one, the contract wants its number
  const old = before ? ml_dsa65.keygen(Buffer.from(before, "hex")) : null;
  const voucher = old ? (await client.readContract({ address, abi, functionName: "platformKeyByFingerprint", args: [fingerprintOf(old.publicKey)] })).index : 0n;
  const call = { address, abi, functionName: "publishPlatformKey", args: [toHex(publicKey), sign(secretKey), voucher, old ? sign(old.secretKey) : "0x"] } as const;
  await client.simulateContract({ ...call, account: owner });
  console.error(`The key ${fingerprint} can go into the registry as number ${count}. Send this from its owner, ${owner}.`);
  if (count && !before) console.error("No key in service has signed for it, so it will count only after a week (PQ_SEED_PREVIOUS).");
  console.error(`From a Safe: Transaction Builder, to ${address}, value 0, data: the long 0x… in the line below.\n`);
  console.log(`cast send ${address} ${encodeFunctionData(call)} --rpc-url https://rpc.xlayer.tech --account xlaunch-deployer`);
}

main().then(
  () => process.exit(0),
  (e: { shortMessage?: string; message: string }) => {
    console.error(e.shortMessage ?? e.message);
    process.exit(1);
  },
);
