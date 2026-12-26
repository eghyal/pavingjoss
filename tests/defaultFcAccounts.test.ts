import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import express from "express";
import {
  DEFAULT_FC_ACCOUNTS,
  defaultFcLoginAllowed,
  provisionDefaultFcAccounts,
  validateDefaultFcSecrets,
} from "../src/services/defaultFcAccounts.ts";

function fixtureSecrets(suffix: string): NodeJS.ProcessEnv {
  return Object.fromEntries(DEFAULT_FC_ACCOUNTS.map(({ secret }, index) => [
    secret, `Temporary fixture only ${index}/${suffix}`,
  ]));
}

test("rejects incomplete, short, and reused initial passwords", () => {
  assert.throws(() => validateDefaultFcSecrets({}), /ERP_DEFAULT_FC_EGHY_PASSWORD/);
  const firstKey = DEFAULT_FC_ACCOUNTS[0].secret;
  assert.throws(() => validateDefaultFcSecrets({ ...fixtureSecrets("123"), [firstKey]: "too-short" }));
  const duplicated = fixtureSecrets("duplicate");
  duplicated[DEFAULT_FC_ACCOUNTS[1].secret] = duplicated[firstKey];
  assert.throws(() => validateDefaultFcSecrets(duplicated), /different passwords/);
});

test("provisions the three protected FC accounts and revokes pre-rotation tokens", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fhtbs-fc-"));
  const previousEnv = process.env.NODE_ENV;
  process.env.DB_DIR = directory;
  process.env.DB_PATH = join(directory, "erp.db");
  process.env.NODE_ENV = "test";
  const { default: db } = await import("../src/db/database.ts");
  const { JWT_SECRET, populateUserSession, requireAuth } = await import("../src/middleware/auth.ts");
  const { requireMaintenancePin } = await import("../src/middleware/requireMaintenancePin.ts");
  const { router: authRouter } = await import("../src/routes/authRoutes.ts");
  const { mobileRouter } = await import("../src/routes/mobileRoutes.ts");
  const app = express();
  app.use(express.json());
  app.use(populateUserSession);
  app.use(authRouter, mobileRouter);
  app.get("/session-fixture", requireAuth, (_req, res) => res.status(204).end());
  let maintenanceCalls = 0;
  app.post("/maintenance-fixture", requireAuth, requireMaintenancePin, (_req, res) => {
    maintenanceCalls++;
    res.status(204).end();
  });
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const origin = `http://127.0.0.1:${address.port}`;
    const check = (token: string) =>
      fetch(origin + "/session-fixture", {
        headers: { Authorization: `Bearer ${token}` },
      });
    const login = (path: string, username: string, password: string) =>
      fetch(origin + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });

    const read = (username: string) => db.prepare(
      "SELECT id, username, password, role, level, status, local_auth_managed, local_auth_version FROM users WHERE username = ?",
    ).get(username) as {
      id: string; username: string; password: string; role: string; level: string; status: string;
      local_auth_managed: number; local_auth_version: number;
    };
    const testData = fixtureSecrets("initial");
    const old = read("Eghy");
    assert.equal(old.local_auth_managed, 0);
    process.env.NODE_ENV = "production";
    assert.equal(defaultFcLoginAllowed(old), false);
    const oldToken = jwt.sign({ id: old.id, username: old.username }, JWT_SECRET);
    assert.equal((await check(oldToken)).status, 401);
    assert.throws(() => provisionDefaultFcAccounts(db, testData), /--rotate-existing/);

    // Exercise both provisioning paths on a database seeded by test mode.
    db.prepare("DELETE FROM users WHERE username = ?").run("admin");
    assert.deepEqual(provisionDefaultFcAccounts(db, testData, { rotateExisting: true }),
      { created: 1, rotated: 2, kept: 0 });
    for (const account of DEFAULT_FC_ACCOUNTS) {
      const current = read(account.username);
      assert.equal(current.role, "FC");
      assert.equal(current.level, "MANAGER");
      assert.equal(current.status, "APPROVED");
      assert.ok(await bcrypt.compare(testData[account.secret]!, current.password));
      for (const path of ["/api/auth/login", "/api/mobile/auth/login"]) {
        const response = await login(path, account.username.toLowerCase(), testData[account.secret]!);
        assert.equal(response.status, 200);
        const session = await response.json() as { user: Record<string, unknown>; token: string };
        assert.equal(session.user.id, current.id);
        assert.equal(session.user.role, "FC");
        assert.equal("local_auth_managed" in session.user, false);
        assert.equal("local_auth_version" in session.user, false);
        assert.equal((await check(session.token)).status, 204);
      }
      assert.throws(() => db.prepare("DELETE FROM users WHERE id = ?").run(current.id));
      assert.throws(() => db.prepare("UPDATE users SET role = 'STAFF' WHERE id = ?").run(current.id));
      assert.throws(() => db.prepare("UPDATE users SET password = '' WHERE id = ?").run(current.id));
    }

    const newAccount = read("Eghy");
    const token = jwt.sign({ id: newAccount.id, username: newAccount.username,
      auth_version: newAccount.local_auth_version }, JWT_SECRET);
    assert.equal((await check(token)).status, 204);
    assert.equal((await check(oldToken)).status, 401);

    const maintenance = (pin?: string) =>
      fetch(origin + "/maintenance-fixture", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      });
    const validPin = "923670";
    assert.equal((await maintenance()).status, 400);
    assert.equal((await maintenance(validPin)).status, 403);
    db.prepare("UPDATE users SET daily_auth_pin_hash = ? WHERE id = ?")
      .run(await bcrypt.hash(validPin, 4), newAccount.id);
    for (let attempt = 0; attempt < 5; attempt++) {
      assert.equal((await maintenance("731285")).status, 403);
    }
    const limited = await maintenance(validPin);
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get("Retry-After")) > 0);
    assert.equal(maintenanceCalls, 0);
    db.prepare("UPDATE maintenance_pin_attempts SET window_until_ms = 0 WHERE user_id = ?")
      .run(newAccount.id);
    assert.equal((await maintenance(validPin)).status, 204);
    assert.equal(maintenanceCalls, 1);

    const replacement = fixtureSecrets("rotation");
    assert.deepEqual(provisionDefaultFcAccounts(db, replacement), { created: 0, rotated: 0, kept: 3 });
    assert.equal(read("Eghy").password, newAccount.password);
    provisionDefaultFcAccounts(db, replacement, { rotateExisting: true });
    assert.equal((await check(token)).status, 401);
    assert.equal(read("Eghy").id, old.id);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    if (previousEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnv;
    db.close();
    await rm(directory, { recursive: true, force: true });
  }
});
