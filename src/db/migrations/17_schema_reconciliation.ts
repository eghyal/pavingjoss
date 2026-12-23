import type { Database } from "better-sqlite3";

/**
 * Menyamakan skema dengan kolom yang sudah dipakai route/service.
 * Idempoten: hanya menambah kolom yang belum ada; kegagalan lain TIDAK ditelan.
 */
const REQUIRED_COLUMNS: Record<string, Array<[column: string, definition: string]>> = {
  users: [
    ["local_auth_managed", "INTEGER NOT NULL DEFAULT 0"],
    ["local_auth_version", "INTEGER NOT NULL DEFAULT 0"],
  ],
  delivery_notes: [
    ["shipping_address", "TEXT"],
    ["recipient_contact", "TEXT"],
    ["notes", "TEXT"],
  ],
  delivery_items: [["notes", "TEXT"]],
  suppliers: [
    ["status", "TEXT DEFAULT 'ACTIVE'"],
    ["is_blacklisted", "INTEGER DEFAULT 0"],
  ],
  work_order_tickets: [["lot_group_index", "INTEGER"]],
  production_manpower: [["role", "TEXT"]],
  pr_items: [
    ["preferred_supplier_id", "TEXT"],
    ["preferred_supplier_name", "TEXT"],
    ["wave_number", "INTEGER"],
    ["station_focus", "TEXT"],
    ["lot_split_label", "TEXT"],
    ["original_baseline_qty", "REAL"],
  ],
};

export function runSchemaReconciliation(db: Database) {
  for (const [table, columns] of Object.entries(REQUIRED_COLUMNS)) {
    const existing = new Set(
      (db.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>).map((c) => c.name),
    );
    if (existing.size === 0) throw new Error(`[Migration 17] Tabel ${table} tidak ditemukan.`);
    for (const [column, definition] of columns) {
      if (!existing.has(column)) db.exec(`ALTER TABLE "${table}" ADD COLUMN "${column}" ${definition}`);
    }
  }
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS protect_default_fc_delete
    BEFORE DELETE ON users WHEN OLD.local_auth_managed = 1
    BEGIN
      SELECT RAISE(ABORT, 'Default Full Control accounts cannot be deleted.');
    END;
    CREATE TRIGGER IF NOT EXISTS protect_default_fc_identity
    BEFORE UPDATE ON users WHEN OLD.local_auth_managed = 1 AND
      (NEW.id IS NOT OLD.id OR NEW.username IS NOT OLD.username OR NEW.local_auth_managed != 1 OR
       NEW.local_auth_version < OLD.local_auth_version OR NEW.role != 'FC' OR NEW.level IS NOT 'MANAGER' OR
       COALESCE(NEW.status, '') NOT IN ('APPROVED', 'ACTIVE') OR NEW.is_approved IS NOT 1)
    BEGIN
      SELECT RAISE(ABORT, 'Default Full Control account privilege is managed by ERP provisioning.');
    END;
    CREATE TRIGGER IF NOT EXISTS protect_default_fc_password
    BEFORE UPDATE OF password ON users
    WHEN OLD.local_auth_managed = 1 AND NEW.password IS NOT OLD.password
      AND NEW.local_auth_version <= OLD.local_auth_version
    BEGIN
      SELECT RAISE(ABORT, 'Rotate the default Full Control credentials with ERP provisioning.');
    END;
    CREATE TRIGGER IF NOT EXISTS revoke_staff_tokens_after_password_change
    AFTER UPDATE OF password ON users
    WHEN NEW.password IS NOT OLD.password AND NEW.local_auth_version = OLD.local_auth_version
    BEGIN
      UPDATE users SET local_auth_version = local_auth_version + 1 WHERE id = NEW.id;
    END;
    CREATE TABLE IF NOT EXISTS maintenance_pin_attempts (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      failures INTEGER NOT NULL,
      window_until_ms INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS shop_payment_proof_owners (
      asset_id TEXT PRIMARY KEY REFERENCES media_assets(id) ON DELETE CASCADE,
      owner TEXT NOT NULL,
      order_id TEXT REFERENCES shop_orders(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS shop_guest_order_access (
      order_id TEXT PRIMARY KEY REFERENCES shop_orders(id) ON DELETE CASCADE,
      token TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
  `);
  // Pelanggan bawaan untuk kasir; tanpa ini quick-settle selalu gagal FOREIGN KEY.
  db.prepare(
    `INSERT OR IGNORE INTO customers (id, name, code) VALUES ('CUS-WALKIN', 'Pelanggan Langsung (Walk-in)', 'CUS-WALKIN')`,
  ).run();
  db.exec(`CREATE INDEX IF NOT EXISTS idx_outbox_aggregate ON outbox_events(aggregate_type, aggregate_id, created_at)`);
}
