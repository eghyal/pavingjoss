import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import Database from "better-sqlite3";
import { dataDirectory } from "../src/config/storagePaths.ts";

const output = process.argv[2] && path.resolve(process.argv[2]);
if (!output) throw new Error("Usage: npx tsx scripts/backup-sqlite.ts /path/to/new-backup-directory");
await fs.mkdir(output, { mode: 0o700 });
for (const [source, name] of [
  [process.env.DB_PATH || path.join(dataDirectory, "erp.db"), "erp.db"],
  [path.join(dataDirectory, "hr_attendance.db"), "hr_attendance.db"],
]) {
  const db = new Database(source, { readonly: true, fileMustExist: true });
  const destination = path.join(output, name);
  try {
    await db.backup(destination);
  } finally {
    db.close();
  }
  const copy = new Database(destination, { readonly: true });
  try {
    if (copy.pragma("integrity_check", { simple: true }) !== "ok") {
      throw new Error(`Backup integrity check failed for ${name}`);
    }
  } finally {
    copy.close();
  }
}
console.log("SQLite backups created and verified.");
