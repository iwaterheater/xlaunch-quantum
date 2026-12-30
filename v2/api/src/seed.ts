// The launchpad's own quantum key as 32 secret bytes: PQ_SEED from the environment, or a file made once in DATA_DIR.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { PQ_SEED_BYTES } from "../../src/lib/pq/statement.ts";
import { CONFIG } from "./config.ts";

const file = `${CONFIG.dataDir.replace(/\/+$/, "")}/quantum.seed`;

export function platformSeed(make = true): Uint8Array {
  const set = CONFIG.pqSeed;
  if (set) {
    if (!/^(0x)?[0-9a-f]{64}$/i.test(set)) throw new Error("PQ_SEED has to be 32 bytes in hex");
    return Buffer.from(set.replace(/^0x/, ""), "hex");
  }
  if (!existsSync(file)) {
    if (!make) throw new Error(`no PQ_SEED and no ${file}`);
    // "wx": two processes starting at once can't each make a key
    try {
      mkdirSync(CONFIG.dataDir, { recursive: true });
      writeFileSync(file, randomBytes(PQ_SEED_BYTES).toString("hex"), { mode: 0o600, flag: "wx" });
      console.log(`made the launchpad's quantum key: ${file} (keep a copy with the database)`);
    } catch (e) {
      if ((e as { code?: string }).code !== "EEXIST") throw e;
    }
  }
  const b = Buffer.from(readFileSync(file, "utf8").trim(), "hex");
  if (b.length !== PQ_SEED_BYTES) throw new Error(`${file} is not a 32-byte key in hex`);
  return b;
}
