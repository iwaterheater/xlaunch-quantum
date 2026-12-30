// Copies everything that can't be fetched again (profiles, calls, people's quantum keys, uploads and the key that signs
// launches) into DATA_DIR/backup, replacing the copy made before. Safe while the server runs.
//
//   docker compose … exec web node --no-warnings api/dist/backup.mjs
//   docker compose … cp web:/data/backup ./site-backup
import { cpSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { CONFIG } from "./config.ts";

const dir = CONFIG.dataDir.replace(/\/+$/, "");
const db = `${dir}/xlaunch.db`;
if (!existsSync(db)) {
  console.error(`no database at ${db}`);
  process.exit(1);
}
const made = `${dir}/backup.new`;
rmSync(made, { recursive: true, force: true });
mkdirSync(made);
// Not a file copy: the newest changes sit in a second file until SQLite moves them over.
new DatabaseSync(db, { readOnly: true }).exec(`VACUUM INTO '${`${made}/xlaunch.db`.replaceAll("'", "''")}'`);
if (existsSync(`${dir}/quantum.seed`)) cpSync(`${dir}/quantum.seed`, `${made}/quantum.seed`, { mode: 0, preserveTimestamps: true });
if (existsSync(CONFIG.uploadDir)) cpSync(CONFIG.uploadDir, `${made}/uploads`, { recursive: true, preserveTimestamps: true });
rmSync(`${dir}/backup`, { recursive: true, force: true });
renameSync(made, `${dir}/backup`);
console.log(`${dir}/backup: the database (${(statSync(`${dir}/backup/xlaunch.db`).size / 1e6).toFixed(1)} MB), uploads${existsSync(`${dir}/backup/quantum.seed`) ? " and the signing key" : "; the signing key is PQ_SEED in the environment, keep it too"}`);
