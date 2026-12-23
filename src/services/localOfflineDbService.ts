import Dexie, { type Table } from "dexie";
import type { NotificationItem } from "@/shared/contexts/NotificationContext";
import { invalidateSmartCache } from "../utils/clientCache";

export interface OfflineAction {
  id?: number;
  entity: string;
  action: "CREATE" | "UPDATE" | "DELETE";
  payload: any;
  timestamp: number;
  status: "pending" | "synced" | "failed";
  error?: string;
}

export interface Customer {
  id: string;
  name: string;
  code: string;
  contact_person?: string;
  email: string;
  phone: string;
  address: string;
  npwp?: string;
  delivered_count?: number;
  pending_count?: number;
  total_deliveries?: number;
  syncStatus?: "synced" | "draft" | "modified";
  lastModified: number;
}

export interface InventoryItem {
  id: string;
  sku: string;
  name: string;
  quantity: number;
  location?: string;
  syncStatus?: "synced" | "draft" | "modified";
  lastModified: number;
}

export interface SyncMetadata {
  key: string;
  lastSync: number;
}

export class ERPlocalDB extends Dexie {
  notifications!: Table<NotificationItem, string>;
  offlineActions!: Table<OfflineAction, number>;
  customers!: Table<Customer, string>;
  inventory!: Table<InventoryItem, string>;
  syncMetadata!: Table<SyncMetadata, string>;

  constructor(name = "ERP_LocalFirstDB") {
    super(name);
    this.version(2).stores({
      notifications: "id, type, timestamp, isRead",
      offlineActions: "++id, entity, action, status, timestamp",
      customers: "id, name, syncStatus, lastModified",
      inventory: "id, sku, name, syncStatus, lastModified",
      syncMetadata: "key, lastSync",
    });

    this.version(3).stores({});
  }
}

export const localDb = new ERPlocalDB();

export function getErpOfflineScope(userId: string | number, epoch: string | null): string {
  return JSON.stringify([window.location.origin, epoch, userId]);
}

export async function clearAllLocalErpCaches(options?: {
  clearDrafts?: boolean;
  clearNotifications?: boolean;
}): Promise<void> {
  try {
    // Legacy records lack a verified owner. Keep them available for reconciliation.
    if (options?.clearNotifications) {
      await localDb.notifications.clear();
    }
  } catch (err) {
    console.warn("[LocalCache] Failed clearing Dexie tables:", err);
  }

  invalidateSmartCache();

  if (options?.clearDrafts !== false && typeof localStorage !== "undefined") {
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (
          k &&
          (k.startsWith("draft_v2_") || k.startsWith("bop_draft_"))
        ) {
          keysToRemove.push(k);
        }
      }
      keysToRemove.forEach((k) => localStorage.removeItem(k));
    } catch {}
  }
}
