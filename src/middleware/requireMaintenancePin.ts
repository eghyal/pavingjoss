import type { NextFunction, Response } from "express";
import bcrypt from "bcrypt";
import db from "../db/database.ts";
import type { AuthenticatedRequest } from "./auth.ts";
import { isValidSixDigitPin } from "../utils/auth.ts";

const windowMs = 15 * 60 * 1000;
const maxFailures = 5;

export function requireMaintenancePin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!req.userId || !req.username) {
    return res.status(401).json({ error: "Masuk kembali untuk mengotorisasi pemeliharaan." });
  }
  const pin: unknown = req.body?.pin;
  if (typeof pin !== "string" || !isValidSixDigitPin(pin)) {
    return res.status(400).json({ code: "DAILY_PIN_REQUIRED", error: "Masukkan enam digit Daily PIN." });
  }

  const now = Date.now();
  const outcome = db.transaction(() => {
    const account = db.prepare("SELECT daily_auth_pin_hash FROM users WHERE id = ?")
      .get(req.userId) as { daily_auth_pin_hash: string | null } | undefined;
    if (!account?.daily_auth_pin_hash) return { status: "unset" } as const;
    const row = db.prepare(
      "SELECT failures, window_until_ms FROM maintenance_pin_attempts WHERE user_id = ?",
    ).get(req.userId) as { failures: number; window_until_ms: number } | undefined;
    const active = row && row.window_until_ms > now ? row : undefined;
    if (active && active.failures >= maxFailures) {
      return { status: "locked", after: Math.ceil((active.window_until_ms - now) / 1000) } as const;
    }
    if (bcrypt.compareSync(pin.trim(), account.daily_auth_pin_hash)) {
      db.prepare("DELETE FROM maintenance_pin_attempts WHERE user_id = ?").run(req.userId);
      return { status: "ok" } as const;
    }
    db.prepare(`
      INSERT INTO maintenance_pin_attempts (user_id, failures, window_until_ms)
      VALUES (?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE
      SET failures = excluded.failures, window_until_ms = excluded.window_until_ms
    `).run(req.userId, (active?.failures ?? 0) + 1, active?.window_until_ms ?? now + windowMs);
    return { status: "invalid" } as const;
  }).immediate();

  if (outcome.status === "unset") {
    return res.status(403).json({ code: "DAILY_PIN_NOT_SET", error: "Atur Daily PIN sebelum melanjutkan." });
  }
  if (outcome.status === "locked") {
    return res.set("Retry-After", String(outcome.after)).status(429).json({
      code: "DAILY_PIN_LOCKED", error: "Terlalu banyak percobaan. Tunggu sebelum mencoba lagi.",
    });
  }
  if (outcome.status === "invalid") {
    return res.status(403).json({ code: "DAILY_PIN_INVALID", error: "Daily PIN tidak cocok." });
  }
  return next();
}
