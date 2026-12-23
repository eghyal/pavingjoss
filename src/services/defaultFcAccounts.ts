import bcrypt from "bcrypt";
import type Database from "better-sqlite3";

export const DEFAULT_FC_ACCOUNTS = [
  { id: "MASTER-1", username: "Eghy", name: "Eghy Al Vandi", secret: "ERP_DEFAULT_FC_EGHY_PASSWORD" },
  { id: "MASTER-2", username: "Ludy", name: "Bachtiar Ludy", secret: "ERP_DEFAULT_FC_LUDY_PASSWORD" },
  { id: "admin", username: "admin", name: "System Admin", secret: "ERP_DEFAULT_FC_SYSTEM_PASSWORD" },
] as const;

export interface LocalAuthState {
  username: string;
  local_auth_version: number;
  local_auth_managed: number;
}

export function isDefaultFcUsername(username: string): boolean {
  const normalized = username.trim().toLowerCase();
  return DEFAULT_FC_ACCOUNTS.some((account) => account.username.toLowerCase() === normalized);
}

export function defaultFcLoginAllowed(user: LocalAuthState): boolean {
  return process.env.NODE_ENV !== "production" ||
    !isDefaultFcUsername(user.username) ||
    user.local_auth_managed === 1;
}

export function matchesLocalAuthVersion(user: LocalAuthState, version: unknown): boolean {
  // Existing staff tokens remain valid until that account's credentials are changed.
  return (version === undefined ? 0 : version) === user.local_auth_version;
}

export function validateDefaultFcSecrets(env: NodeJS.ProcessEnv): string[] {
  const passwords = DEFAULT_FC_ACCOUNTS.map(({ secret }) => {
    const password = env[secret];
    if (!password || password !== password.trim() ||
        password.length < 16 || Buffer.byteLength(password) > 72) {
      throw new Error(`Set ${secret} to a unique password of at least 16 characters and at most 72 bytes.`);
    }
    return password;
  });
  if (new Set(passwords).size !== passwords.length) {
    throw new Error("Default Full Control accounts require different passwords.");
  }
  return passwords;
}

export function provisionDefaultFcAccounts(
  db: Database.Database,
  env: NodeJS.ProcessEnv,
  { rotateExisting = false }: { rotateExisting?: boolean } = {},
): { created: number; rotated: number; kept: number } {
  const passwords = validateDefaultFcSecrets(env);
  const hashes = passwords.map((password) => bcrypt.hashSync(password, 12));

  return db.transaction(() => {
    const result = { created: 0, rotated: 0, kept: 0 };
    const group = db.prepare(
      "INSERT OR IGNORE INTO chat_participants (thread_id, username) VALUES ('THREAD-GENERAL', ?)",
    );
    DEFAULT_FC_ACCOUNTS.forEach((account, index) => {
      const matches = db.prepare(
        "SELECT id, username, local_auth_managed FROM users WHERE TRIM(username) = ? COLLATE NOCASE",
      ).all(account.username) as Array<{ id: string; username: string; local_auth_managed: number }>;
      if (matches.length > 1) {
        throw new Error(`Resolve the duplicate ${account.username} usernames before provisioning.`);
      }

      const existing = matches[0];
      if (!existing) {
        db.prepare(`
          INSERT INTO users
            (id, username, password, role, level, name, status, is_approved, local_auth_managed)
          VALUES (?, ?, ?, 'FC', 'MANAGER', ?, 'APPROVED', 1, 1)
        `).run(account.id, account.username, hashes[index], account.name);
        group.run(account.username);
        result.created++;
      } else if (rotateExisting) {
        db.prepare(`
          UPDATE users
          SET password = ?, role = 'FC', level = 'MANAGER', status = 'APPROVED',
              is_approved = 1, daily_auth_pin_hash = NULL, local_auth_managed = 1,
              local_auth_version = local_auth_version + 1
          WHERE id = ?
        `).run(hashes[index], existing.id);
        db.prepare("DELETE FROM mobile_push_devices WHERE user_id = ?").run(existing.id);
        group.run(existing.username);
        result.rotated++;
      } else if (existing.local_auth_managed === 1) {
        result.kept++;
      } else {
        throw new Error(`Review the existing ${account.username} account, then explicitly provision with --rotate-existing.`);
      }
    });
    return result;
  }).immediate();
}
