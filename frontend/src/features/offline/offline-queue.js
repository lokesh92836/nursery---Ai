const DB_NAME = "krishinest_offline_db";
const STORE_NAME = "sync_queue";
const FALLBACK_KEY = "krishinest_offline_queue_v1";

function canUseIndexedDb() {
  return typeof indexedDB !== "undefined";
}

function readFallback() {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(FALLBACK_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeFallback(items) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(FALLBACK_KEY, JSON.stringify(items));
  } catch {
    // ignore quota issues
  }
}

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function listQueueItems() {
  if (!canUseIndexedDb()) return readFallback();
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result || []).sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
      req.onerror = () => reject(req.error);
    });
  } catch {
    return readFallback();
  }
}

export async function putQueueItem(item) {
  const saveFallback = () => {
    const items = readFallback().filter((entry) => entry.id !== item.id);
    items.push(item);
    writeFallback(items);
    return item;
  };
  if (!canUseIndexedDb()) return saveFallback();
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return item;
  } catch {
    return saveFallback();
  }
}

export async function removeQueueItem(id) {
  const removeFallback = () => writeFallback(readFallback().filter((entry) => entry.id !== id));
  if (!canUseIndexedDb()) {
    removeFallback();
    return;
  }
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    removeFallback();
  }
}

export function createQueueEntry(kind, targetId, payload, label = "") {
  const id = typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return {
    id,
    kind,
    targetId: targetId || null,
    label: label || kind,
    payload,
    status: "pending",
    error: "",
    createdAt: new Date().toISOString(),
  };
}

export function summarizeQueue(items) {
  return {
    total: items.length,
    pending: items.filter((item) => item.status === "pending").length,
    conflicts: items.filter((item) => item.status === "conflict").length,
  };
}

export function mergeConflictRevision(item, latestRecord) {
  if (!latestRecord || typeof latestRecord !== "object") return item;
  return {
    ...item,
    status: "pending",
    error: "",
    payload: {
      ...item.payload,
      revision: latestRecord.revision || 1,
    },
  };
}

export async function syncOfflineQueue(items, handlers, storageOps) {
  const results = { synced: [], conflicts: [], deferred: [] };
  for (const item of items) {
    if (item.status !== "pending") continue;
    try {
      await handlers.execute(item);
      await storageOps.remove(item.id);
      results.synced.push(item.id);
    } catch (err) {
      const status = err?.status;
      if (status === 409) {
        const conflicted = {
          ...item,
          status: "conflict",
          error: err.message || "Record was updated elsewhere (revision conflict).",
        };
        await storageOps.put(conflicted);
        results.conflicts.push(conflicted);
      } else if (status === 0 || (typeof navigator !== "undefined" && !navigator.onLine)) {
        results.deferred.push(item.id);
        break;
      } else {
        const failed = {
          ...item,
          status: "conflict",
          error: err?.message || "Sync failed.",
        };
        await storageOps.put(failed);
        results.conflicts.push(failed);
      }
    }
  }
  return results;
}
