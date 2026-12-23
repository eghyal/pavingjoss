import "dotenv/config";
import { randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import { isDefaultFcUsername, provisionDefaultFcAccounts, validateDefaultFcSecrets } from "../src/services/defaultFcAccounts.ts";

if (process.argv.includes("--defaults")) {
  validateDefaultFcSecrets(process.env);
  const { default: db, initDb } = await import("../src/db/database.ts");
  try {
    initDb();
    const result = provisionDefaultFcAccounts(db, process.env, {
      rotateExisting: process.argv.includes("--rotate-existing"),
    });
    console.log(`Default ERP administrators ready. Created ${result.created}, rotated ${result.rotated}, kept ${result.kept}.`);
  } finally {
    db.close();
  }
} else {
  if (process.argv.length > 2) throw new Error("Use --defaults [--rotate-existing] or run with no arguments.");
  await createAdministrator();
}

async function createAdministrator() {

  const username = process.env.ERP_BOOTSTRAP_ADMIN_USERNAME?.trim();
  const password = process.env.ERP_BOOTSTRAP_ADMIN_PASSWORD;
  if (!username || !/^[\p{L}\p{N}_.@-]{3,80}$/u.test(username) ||
      !password || password !== password.trim() || password.length < 16 || Buffer.byteLength(password) > 72) {
    throw new Error("Set a valid administrator name and a password of 16–72 bytes.");
  }
  if (isDefaultFcUsername(username)) {
    throw new Error("Use --defaults to provision default Full Control accounts.");
  }
  const { default: db, initDb } = await import("../src/db/database.ts");
  initDb();
  db.transaction(() => {
    const existingAccount = db.prepare(`
      SELECT 1 FROM users WHERE TRIM(username) = ? COLLATE NOCASE OR TRIM(name) = ? COLLATE NOCASE
    `).get(username, username);
    if (existingAccount) {
      throw new Error("This account already exists. Use the existing account administration flow.");
    }
    db.prepare(`
      INSERT INTO users (id, username, name, password, role, level, status, is_approved)
      VALUES (?, ?, ?, ?, 'FC', 'MANAGER', 'APPROVED', 1)
    `).run(randomUUID(), username, username, bcrypt.hashSync(password, 12));
    db.prepare("INSERT OR IGNORE INTO chat_participants (thread_id, username) VALUES ('THREAD-GENERAL', ?)")
      .run(username);
  }).immediate();
  db.close();
  console.log("ERP administrator created.");
}
