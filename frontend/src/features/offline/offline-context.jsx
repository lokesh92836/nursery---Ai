"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api-client";
import { QUERY_KEYS, invalidateDomainQueries } from "@/lib/query-client";
import {
  createQueueEntry,
  listQueueItems,
  mergeConflictRevision,
  putQueueItem,
  removeQueueItem,
  summarizeQueue,
  syncOfflineQueue,
} from "./offline-queue";

const OfflineContext = createContext(null);

async function registerBackgroundSync() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    if ("sync" in reg) {
      await reg.sync.register("krishinest-offline-sync");
    }
  } catch {
    // Background Sync not supported or permission denied; online event handles fallback
  }
}

export function OfflineProvider({ children }) {
  const queryClient = useQueryClient();
  const [online, setOnline] = useState(true);
  const [items, setItems] = useState([]);
  const [syncing, setSyncing] = useState(false);

  const reloadQueue = useCallback(async () => {
    const list = await listQueueItems();
    setItems(list);
    return list;
  }, []);

  const executeItem = useCallback(async (item) => {
    if (item.kind === "batch_edit") {
      if (item.targetId) {
        return apiClient.updateNurseryBatch(item.targetId, item.payload);
      }
      return apiClient.createNurseryBatch(item.payload);
    }
    if (item.kind === "seed_edit") {
      if (item.targetId) {
        return apiClient.updateSeedLot(item.targetId, item.payload);
      }
      return apiClient.createSeedLot(item.payload);
    }
    if (item.kind === "qr_scan") {
      const raw = item.payload?.rawText || "";
      const token = item.payload?.token;
      if (token) {
        try {
          const [passport, verification] = await Promise.all([
            apiClient.getPublicPassport(token),
            apiClient.verifyPublicPassport(token).catch(() => null),
          ]);
          return { passport, verification, matched: null, raw };
        } catch (err) {
          if (err?.status !== 404) throw err;
          const listings = await apiClient.listMarketplace();
          return { passport: null, verification: null, matched: listings.find((l) => l.batch_id === token) || null, raw };
        }
      }
      return { raw, synced: true };
    }
    throw new Error(`Unsupported offline action: ${item.kind}`);
  }, []);

  const syncNow = useCallback(async () => {
    if (typeof navigator !== "undefined" && !navigator.onLine) return { synced: [], conflicts: [], deferred: [] };
    const current = await listQueueItems();
    if (!current.some((entry) => entry.status === "pending")) return { synced: [], conflicts: [], deferred: [] };
    setSyncing(true);
    try {
      const result = await syncOfflineQueue(
        current,
        { execute: executeItem },
        { put: putQueueItem, remove: removeQueueItem }
      );
      await reloadQueue();
      if (result.synced.length) {
        await invalidateDomainQueries(queryClient, [
          QUERY_KEYS.nurseryBatches,
          QUERY_KEYS.nurserySheds,
          QUERY_KEYS.myListings,
          QUERY_KEYS.marketplaceListings,
        ]);
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("krishinest:offline-synced", { detail: result }));
        }
      }
      return result;
    } finally {
      setSyncing(false);
    }
  }, [executeItem, queryClient, reloadQueue]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setOnline(navigator.onLine);
    void reloadQueue().then((list) => {
      if (navigator.onLine && list.some((i) => i.status === "pending")) {
        void syncNow();
      }
    });

    const onOnline = () => {
      setOnline(true);
      void syncNow();
    };
    const onOffline = () => setOnline(false);
    const onMessage = (event) => {
      if (event.data?.type === "SYNC_OFFLINE_QUEUE") {
        void syncNow();
      }
    };

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    navigator.serviceWorker?.addEventListener?.("message", onMessage);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      navigator.serviceWorker?.removeEventListener?.("message", onMessage);
    };
  }, [reloadQueue, syncNow]);

  const enqueue = useCallback(async (kind, targetId, payload, label) => {
    const entry = createQueueEntry(kind, targetId, payload, label);
    await putQueueItem(entry);
    await reloadQueue();
    await registerBackgroundSync();
    return entry;
  }, [reloadQueue]);

  const discardItem = useCallback(async (id) => {
    await removeQueueItem(id);
    await reloadQueue();
  }, [reloadQueue]);

  const retryWithLatestRevision = useCallback(async (item) => {
    if (!item.targetId || (item.kind !== "batch_edit" && item.kind !== "seed_edit")) {
      await putQueueItem({ ...item, status: "pending", error: "", updatedAt: Date.now() });
      await reloadQueue();
      return syncNow();
    }
    let latest = null;
    if (item.kind === "batch_edit") {
      const all = await apiClient.listNurseryBatches();
      latest = all.find((b) => b.id === item.targetId);
    } else if (item.kind === "seed_edit") {
      const all = await apiClient.listSeedLots();
      latest = all.find((s) => s.id === item.targetId);
    }
    const updated = mergeConflictRevision(item, latest || { revision: (item.payload?.revision || 1) + 1 });
    await putQueueItem(updated);
    await reloadQueue();
    return syncNow();
  }, [reloadQueue, syncNow]);

  const summary = summarizeQueue(items);

  return (
    <OfflineContext.Provider
      value={{
        online,
        items,
        syncing,
        pendingCount: summary.pending,
        conflictCount: summary.conflicts,
        enqueue,
        syncNow,
        discardItem,
        retryWithLatestRevision,
        reloadQueue,
      }}
    >
      {children}
    </OfflineContext.Provider>
  );
}

export function useOfflineSync() {
  const ctx = useContext(OfflineContext);
  if (!ctx) {
    throw new Error("useOfflineSync must be used inside OfflineProvider");
  }
  return ctx;
}
