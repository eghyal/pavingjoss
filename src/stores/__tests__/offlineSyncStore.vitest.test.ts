import { beforeEach, describe, expect, it, vi } from "vitest";

const disk = new Map<string, unknown>();
vi.mock("idb-keyval", () => ({
  get: async (key: string) => disk.get(key),
  update: async (key: string, change: (value: unknown) => unknown) => {
    const next = change(disk.get(key));
    if (disk.has("fail") ||
        (disk.has("fail-review") && Boolean((next as { failedQueue?: unknown[] })?.failedQueue?.length))) {
      throw new Error("write failed");
    }
    disk.set(key, next);
  },
}));
const apiFetch = vi.fn();
vi.mock("@/utils/api", () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }));

import { useOfflineSyncStore } from "../offlineSyncStore";

const urls = () => useOfflineSyncStore.getState().syncQueue.map((e) => e.url);

describe("offlineSyncStore", () => {
  beforeEach(async () => {
    disk.clear();
    apiFetch.mockReset();
    useOfflineSyncStore.setState({ syncQueue: [], failedQueue: [], isSyncing: false, isOffline: false, scope: "test" });
    for (const url of ["/a", "/b"]) await useOfflineSyncStore.getState().queueRequest(url, "POST", {});
  });

  it("menahan seluruh antrean saat sesi habis (401)", async () => {
    apiFetch.mockResolvedValue({ ok: false, status: 401 });
    await useOfflineSyncStore.getState().syncPendingRequests();
    expect(urls()).toEqual(["/a", "/b"]);
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });

  it("honors the persisted Retry-After across a second drain", async () => {
    apiFetch.mockResolvedValue({ ok: false, status: 429, retryAfterMs: 30_000 });
    await useOfflineSyncStore.getState().syncPendingRequests();
    await useOfflineSyncStore.getState().loadQueue();
    expect(urls()).toEqual(["/a", "/b"]);
    await useOfflineSyncStore.getState().syncPendingRequests();
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });

  it("menyimpan penolakan permanen untuk ditinjau, bukan membuangnya", async () => {
    apiFetch.mockResolvedValueOnce({ ok: false, status: 422, error: "Qty salah" }).mockResolvedValueOnce({ ok: true, status: 200, data: { success: true } });
    await useOfflineSyncStore.getState().syncPendingRequests();
    expect(urls()).toEqual([]);
    expect(useOfflineSyncStore.getState().failedQueue).toMatchObject([{ url: "/a", error: "Qty salah" }]);
    expect(disk.get("erp-field-outbox:test")).toMatchObject({ failedQueue: [{ url: "/a" }] });
  });

  it("tidak menghapus catatan yang masuk saat sinkronisasi berjalan", async () => {
    apiFetch.mockImplementation(async (url: string) => {
      if (url === "/a") await useOfflineSyncStore.getState().queueRequest("/baru", "POST", {});
      return { ok: true, status: 200, data: { success: true } };
    });
    await useOfflineSyncStore.getState().syncPendingRequests();
    expect(urls()).toEqual(["/baru"]);
    expect(disk.get("erp-field-outbox:test")).toMatchObject({ syncQueue: [{ url: "/baru" }] });
  });

  it("keeps a rejected event on disk if the status write fails", async () => {
    apiFetch.mockResolvedValue({ ok: false, status: 422 });
    disk.set("fail-review", true);
    await useOfflineSyncStore.getState().syncPendingRequests();
    await useOfflineSyncStore.getState().loadQueue();
    expect(urls()).toEqual(["/a", "/b"]);
    expect(useOfflineSyncStore.getState().failedQueue).toEqual([]);
  });

  it("does not mark a new record saved when the disk write fails", async () => {
    disk.set("fail", true);
    await expect(useOfflineSyncStore.getState().queueRequest("/baru", "POST", {})).rejects.toThrow("belum tersimpan");
    expect(urls()).toEqual(["/a", "/b"]);
  });

  it("separates work from different accounts", async () => {
    useOfflineSyncStore.getState().setScope("second");
    await useOfflineSyncStore.getState().loadQueue();
    expect(urls()).toEqual([]);
    await useOfflineSyncStore.getState().syncPendingRequests();
    expect(apiFetch).not.toHaveBeenCalled();
    useOfflineSyncStore.getState().setScope("test");
    await useOfflineSyncStore.getState().loadQueue();
    expect(urls()).toEqual(["/a", "/b"]);
  });

  it("keeps an ambiguous response for review and does not replay it", async () => {
    apiFetch.mockResolvedValueOnce({ ok: true, data: "<html>Maintenance</html>", status: 200 })
      .mockResolvedValueOnce({ ok: true, data: { ok: true }, status: 200 });
    await useOfflineSyncStore.getState().syncPendingRequests();
    expect(useOfflineSyncStore.getState().failedQueue).toMatchObject([{ url: "/a" }]);
    await useOfflineSyncStore.getState().syncPendingRequests();
    expect(apiFetch).toHaveBeenCalledTimes(2);
  });

  it("does not reclaim an active send when Web Locks are unavailable", async () => {
    let acknowledge!: (result: unknown) => void;
    apiFetch.mockImplementationOnce(() => new Promise((resolve) => { acknowledge = resolve; }));
    apiFetch.mockResolvedValue({ ok: true, data: { success: true }, status: 200 });
    const firstTab = useOfflineSyncStore.getState().syncPendingRequests();
    try {
      await vi.waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(1));
      useOfflineSyncStore.setState({ isSyncing: false });
      await useOfflineSyncStore.getState().syncPendingRequests();
      expect(apiFetch).toHaveBeenCalledTimes(1);
      expect(useOfflineSyncStore.getState().failedQueue).toEqual([]);
    } finally {
      acknowledge?.({ ok: true, data: { success: true }, status: 200 });
      await firstTab;
    }
    expect(urls()).toEqual([]);
  });
});
