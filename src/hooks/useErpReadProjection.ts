import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ERPlocalDB, getErpOfflineScope } from "../services/localOfflineDbService";
import { useAuth } from "@/shared/contexts/AuthContext";
import { apiFetch } from "../utils/api";

const sources = {
  customers: "/api/sales/customers",
  inventory: "/api/inventory",
};

type ProjectionRow<T> = T & {
  syncStatus: "synced";
  lastModified: number;
};

export function useErpReadProjection<T extends { id: string | number }>(entity: keyof typeof sources) {
  const { user, token, isAuthChecking, datasetEpoch } = useAuth();
  const scope = token && user?.id != null && !isAuthChecking
    ? getErpOfflineScope(user.id, datasetEpoch)
    : null;
  const db = useMemo(
    () => scope ? new ERPlocalDB(`ERP_LocalFirstDB:${scope}`) : null,
    [scope],
  );
  const table = useMemo(
    () => db?.table<ProjectionRow<T>, string | number>(entity) ?? null,
    [db, entity],
  );
  const username = user?.username;
  const activeRequest = useRef<AbortController | null>(null);
  const session = useRef({ db, token });
  session.current = { db, token };
  const [failure, setFailure] = useState<{ db: typeof db; message: string } | null>(null);

  const snapshot = useLiveQuery(async () => {
    if (!table) return undefined;
    const rows = await table.orderBy("lastModified").reverse().toArray();
    return { table, rows };
  }, [table]);

  const refreshCloud = useCallback(async () => {
    if (!db || !table || !username || !navigator.onLine || !token) return;
    if (session.current.db !== db || session.current.token !== token) return;
    activeRequest.current?.abort();
    const request = new AbortController();
    activeRequest.current = request;
    const isCurrent = () => !request.signal.aborted
      && session.current.db === db && session.current.token === token;

    try {
      const generation = await db.transaction("rw", db.syncMetadata, async () => {
        const previous = await db.syncMetadata.get(entity);
        const next = (previous?.lastSync ?? 0) + 1;
        await db.syncMetadata.put({ key: entity, lastSync: next });
        return next;
      });
      if (!isCurrent()) return;
      const response = await apiFetch<T[]>(
        sources[entity],
        { cache: "no-store", signal: request.signal, headers: { Authorization: `Bearer ${token}` } },
        username,
      );
      if (!isCurrent()) return;
      const rows = response.data;
      const valid = response.ok && Array.isArray(rows) && rows.every(
        (row) => row && (typeof row.id === "number" || typeof row.id === "string"),
      );
      const forbidden = response.status === 401 || response.status === 403;
      if (valid || forbidden) {
        await db.transaction("rw", db.syncMetadata, table, async () => {
          if (!isCurrent() || (await db.syncMetadata.get(entity))?.lastSync !== generation) return;
          await table.clear();
          if (valid) {
            const now = Date.now();
            await table.bulkPut(rows.map((row) => ({ ...row, syncStatus: "synced", lastModified: now })));
          }
        });
      }
      if (isCurrent()) {
        setFailure(valid ? null : { db, message: response.error || "Data belum dapat dimuat dari server." });
      }
    } catch (error) {
      if (isCurrent()) {
        console.error("Could not refresh local ERP data", error);
        setFailure({ db, message: "Data belum dapat dimuat. Coba muat ulang." });
      }
    }
  }, [db, entity, table, token, username]);

  useEffect(() => {
    void refreshCloud();
    window.addEventListener("online", refreshCloud);
    return () => {
      activeRequest.current?.abort();
      window.removeEventListener("online", refreshCloud);
    };
  }, [refreshCloud]);

  useEffect(() => () => {
    if (db?.isOpen()) db.close({ disableAutoOpen: false });
  }, [db]);

  const removeLocal = useCallback(async (id: string) => {
    if (!db || !table || session.current.db !== db || session.current.token !== token) return;
    activeRequest.current?.abort();
    await db.transaction("rw", table, db.syncMetadata, async () => {
      const previous = await db.syncMetadata.get(entity);
      await db.syncMetadata.put({ key: entity, lastSync: (previous?.lastSync ?? 0) + 1 });
      await table.delete(id);
    });
  }, [db, table, token, entity]);

  const syncError = failure?.db === db ? failure?.message ?? null : null;
  return {
    rows: snapshot?.table === table ? snapshot?.rows ?? [] : [],
    isLoading: Boolean(table && snapshot?.table !== table && !syncError),
    syncError,
    removeLocal,
    refreshCloud,
  };
}
