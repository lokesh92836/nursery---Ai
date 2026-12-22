import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const compressionSource = await readFile(new URL("../src/lib/image-compression.js", import.meta.url), "utf8");
const { fitDimensions } = await import(`data:text/javascript;base64,${Buffer.from(compressionSource).toString("base64")}`);

const queueSource = await readFile(new URL("../src/features/offline/offline-queue.js", import.meta.url), "utf8");
const { createQueueEntry, summarizeQueue, mergeConflictRevision, syncOfflineQueue } = await import(
  `data:text/javascript;base64,${Buffer.from(queueSource).toString("base64")}`
);

const lowBwSource = await readFile(new URL("../src/features/settings/low-bandwidth-storage.js", import.meta.url), "utf8");
const { readLowBandwidthPreference, writeLowBandwidthPreference, LOW_BANDWIDTH_KEY } = await import(
  `data:text/javascript;base64,${Buffer.from(lowBwSource).toString("base64")}`
);

test("fitDimensions scales down oversized images while preserving aspect ratio", () => {
  assert.deepEqual(fitDimensions(3200, 1600, 1600), { width: 1600, height: 800 });
  assert.deepEqual(fitDimensions(1200, 900, 1600), { width: 1200, height: 900 });
  assert.deepEqual(fitDimensions(1920, 1080, 960), { width: 960, height: 540 });
});

test("offline queue tracks pending items, detects 409 conflicts, and merges latest revision", async () => {
  const store = new Map();
  const item1 = createQueueEntry("batch_edit", "b1", { plant_count: 20, revision: 1 }, "Batch 1");
  const item2 = createQueueEntry("seed_edit", "s1", { quantity: 50, revision: 1 }, "Seed 1");
  store.set(item1.id, item1);
  store.set(item2.id, item2);

  assert.deepEqual(summarizeQueue([...store.values()]), { total: 2, pending: 2, conflicts: 0 });

  const result = await syncOfflineQueue(
    [...store.values()],
    {
      execute: async (item) => {
        if (item.targetId === "b1") {
          const err = new Error("This batch changed elsewhere.");
          err.status = 409;
          throw err;
        }
        return { ok: true };
      },
    },
    {
      put: async (updated) => store.set(updated.id, updated),
      remove: async (id) => store.delete(id),
    }
  );

  assert.deepEqual(result.synced, [item2.id]);
  assert.equal(result.conflicts.length, 1);
  assert.equal(store.get(item1.id).status, "conflict");

  const retried = mergeConflictRevision(store.get(item1.id), { revision: 3 });
  assert.equal(retried.status, "pending");
  assert.equal(retried.payload.revision, 3);
});

test("low-bandwidth preference persists and clears cleanly", () => {
  const map = new Map();
  const storage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
  assert.equal(readLowBandwidthPreference(storage), false);
  writeLowBandwidthPreference(true, storage);
  assert.equal(map.get(LOW_BANDWIDTH_KEY), "true");
  assert.equal(readLowBandwidthPreference(storage), true);
  writeLowBandwidthPreference(false, storage);
  assert.equal(readLowBandwidthPreference(storage), false);
});

test("PWA manifest and service worker declare 192/512/maskable icons and offline shell", async () => {
  const manifest = JSON.parse(await readFile(new URL("../public/manifest.webmanifest", import.meta.url), "utf8"));
  const sizes = manifest.icons.map((i) => `${i.sizes}:${i.purpose || "any"}`);
  assert.ok(sizes.includes("192x192:any"));
  assert.ok(sizes.includes("512x512:any"));
  assert.ok(sizes.includes("512x512:maskable"));

  const sw = await readFile(new URL("../public/sw.js", import.meta.url), "utf8");
  assert.ok(sw.includes("/offline"));
  assert.ok(sw.includes("krishinest-offline-sync"));
  assert.ok(sw.includes("addEventListener(\"push\""));
});
