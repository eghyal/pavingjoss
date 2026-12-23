import { create } from "zustand";
import { get, update } from "idb-keyval";
import { apiFetch } from "@/utils/api";

interface OfflineEvent {
  id: string;
  url: string;
  method: string;
  body: Record<string, unknown>;
  timestamp: number;
  error?: string;
  sentWithoutReceipt?: boolean;
  lease?: { attempt: string; expiresAt: number };
  retryNotBeforeMs?: number;
}

interface StoredQueue {
  syncQueue: OfflineEvent[];
  failedQueue: OfflineEvent[];
}

interface OfflineSyncState extends StoredQueue {
  scope: string | null;
  isOffline: boolean;
  isSyncing: boolean;
  setScope: (scope: string | null) => void;
  setOfflineStatus: (status: boolean) => void;
  queueRequest: (url: string, method: string, body: Record<string, unknown>) => Promise<void>;
  syncPendingRequests: () => Promise<void>;
  loadQueue: () => Promise<void>;
}

function emptyQueue(): StoredQueue {
  return { syncQueue: [], failedQueue: [] };
}

function storageKey(scope: string): string {
  return `erp-field-outbox:${scope}`;
}

const sendLeaseMs = 120_000;

async function changeQueue(
  scope: string,
  change: (queue: StoredQueue) => StoredQueue,
): Promise<StoredQueue> {
  let committed = emptyQueue();
  await update<StoredQueue>(storageKey(scope), (queue) => {
    committed = change(queue ?? emptyQueue());
    return committed;
  });
  return committed;
}

export const useOfflineSyncStore = create<OfflineSyncState>((set, getState) => ({
  ...emptyQueue(),
  scope: null,
  isOffline: typeof navigator !== "undefined" && !navigator.onLine,
  isSyncing: false,

  setScope: (scope) => {
    if (scope === getState().scope) return;
    set({ scope, isSyncing: false, ...emptyQueue() });
  },

  setOfflineStatus: (isOffline) => {
    set({ isOffline });
    if (!isOffline) void getState().syncPendingRequests();
  },

  loadQueue: async () => {
    const { scope } = getState();
    if (!scope) return;
    const queue = await get<StoredQueue>(storageKey(scope));
    if (scope === getState().scope) set(queue ?? emptyQueue());
  },

  queueRequest: async (url, method, body) => {
    const { scope } = getState();
    if (!scope) throw new Error("Masuk kembali sebelum menyimpan pekerjaan lapangan.");
    const entry = { id: crypto.randomUUID(), url, method, body, timestamp: Date.now() };
    try {
      const queue = await changeQueue(scope, (current) => ({
        ...current,
        syncQueue: [...current.syncQueue, entry],
      }));
      if (scope === getState().scope) set(queue);
    } catch (error) {
      throw new Error("Pekerjaan belum tersimpan di perangkat. Coba simpan lagi.", { cause: error });
    }
  },

  syncPendingRequests: async () => {
    const { scope, isOffline, isSyncing } = getState();
    if (!scope || isOffline || isSyncing) return;

    const drain = async () => {
      if (getState().scope !== scope || getState().isSyncing) return;
      set({ isSyncing: true });
      try {
        const current = await get<StoredQueue>(storageKey(scope));
        for (const pending of current?.syncQueue ?? []) {
          if (getState().scope !== scope || getState().isOffline) break;
          const attempt = crypto.randomUUID();
          const now = Date.now();
          const durable = pending.url === "/api/production/terminal/daily-records";
          let alreadySent = false;
          const claimedQueue = await changeQueue(scope, (queue) => ({
            ...queue,
            syncQueue: queue.syncQueue.map((entry) => {
              if (entry.id !== pending.id || (entry.lease && entry.lease.expiresAt > now) ||
                  (entry.retryNotBeforeMs ?? 0) > now) return entry;
              alreadySent = entry.sentWithoutReceipt === true;
              return {
                ...entry,
                sentWithoutReceipt: !durable,
                lease: { attempt, expiresAt: now + sendLeaseMs },
              };
            }),
          }));
          const event = claimedQueue.syncQueue.find((entry) =>
            entry.id === pending.id && entry.lease?.attempt === attempt);
          if (!event) break;
          const release = (keepAmbiguous: boolean, retryNotBeforeMs?: number) => changeQueue(scope, (queue) => ({
            ...queue,
            syncQueue: queue.syncQueue.map((entry) =>
              entry.id === event.id && entry.lease?.attempt === attempt
                ? { ...entry, lease: undefined, sentWithoutReceipt: keepAmbiguous, retryNotBeforeMs }
                : entry),
          }));
          if (getState().scope !== scope || getState().isOffline) {
            await release(alreadySent);
            break;
          }
          const reviewMessage = "Hasil belum dikonfirmasi. Periksa ERP sebelum mengirim kembali.";
          let error = alreadySent && !durable ? reviewMessage : undefined;
          if (!error) {
            const result = await apiFetch(event.url, {
              method: event.method,
              body: JSON.stringify(event.body),
              idempotencyKey: event.id,
              headers: { "Idempotency-Key": event.id },
            }, "", 0, 0, 0);
            const data = result.data;
            const acknowledged = result.ok && data && typeof data === "object" &&
              data.success !== false && data.ok !== false &&
              (data.success === true || data.ok === true) &&
              (!durable || (typeof data.record?.id === "string" && data.record.id &&
                data.record.idempotency_key === event.id));
            if (!acknowledged) {
              if (result.status === 401 || result.status === 429) {
                await release(false, result.status === 429 ? Date.now() + (result.retryAfterMs ?? 5_000) : undefined);
                break;
              }
              if (result.ok || !result.status || result.status >= 500 || [408, 425].includes(result.status)) {
                if (durable) {
                  await release(false);
                  break;
                }
                error = reviewMessage;
              } else {
                error = result.error || `HTTP ${result.status}`;
              }
            }
          }
          const next = await changeQueue(scope, (queue) => {
            const match = (entry: OfflineEvent) =>
              entry.id === event.id && entry.lease?.attempt === attempt;
            if (!queue.syncQueue.some(match)) return queue;
            return {
              syncQueue: queue.syncQueue.filter((entry) => !match(entry)),
              failedQueue: !error || queue.failedQueue.some((entry) => entry.id === event.id)
                ? queue.failedQueue
                : [...queue.failedQueue, { ...event, lease: undefined, error }],
            };
          });
          if (getState().scope === scope) set(next);
        }
      } catch (error) {
        console.error("Failed to synchronize stored field work", error);
      } finally {
        if (getState().scope === scope) set({ isSyncing: false });
      }
    };

    if (typeof navigator !== "undefined" && navigator.locks) {
      await navigator.locks.request(storageKey(scope), drain);
    } else {
      await drain();
    }
  },
}));
