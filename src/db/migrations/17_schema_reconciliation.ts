import type { Database } from "better-sqlite3";

/**
 * Menyamakan skema dengan kolom yang sudah dipakai route/service.
 * Idempoten: hanya menambah kolom yang belum ada; kegagalan lain TIDAK ditelan.
 */
const REQUIRED_COLUMNS: Record<string, Array<[column: string, definition: string]>> = {
  item_supplier_prices: [["created_at", "DATETIME"]],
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
