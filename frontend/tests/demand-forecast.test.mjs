import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const source = await readFile(new URL("../src/features/nursery/demand-forecast.js", import.meta.url), "utf8");
const { calculateDemand } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
const now = Date.parse("2026-12-13T00:00:00Z"), ago = days => new Date(now - days * 86400000).toISOString();
const batches = [{ id: "a", crop: "Tomato", variety: "Local", status: "active", growth_stage: "ready", plant_count: 50 }, { id: "b", crop: "Tomato", variety: "Other", status: "active", growth_stage: "sown", plant_count: 100 }, { id: "demo", crop: "Sample", is_sample: true, status: "active", plant_count: 500 }];
test("uses fulfillment dates and requires enough order history", () => {
 const orders = [{ batch_id: "a", status: "fulfilled", quantity: 60, created_at: ago(100), updated_at: ago(70) }, { batch_id: "b", status: "fulfilled", quantity: 30, created_at: ago(50), updated_at: ago(10) }, { batch_id: "demo", status: "fulfilled", quantity: 500, created_at: ago(50), updated_at: ago(10) }];
 const result = calculateDemand(batches, orders, now);
 assert.equal(result.activePlants, 150); assert.equal(result.readyPlants, 50); assert.equal(result.recentFulfilled, 90); assert.equal(result.estimate, 30);
 assert.deepEqual(result.periods.map(p => p.plants), [60, 0, 30]);
 assert.equal(calculateDemand(batches, orders.slice(1), now).estimate, null);
});
test("compares pending commitments with their linked batch rather than pooling stock", () => {
 const orders = [{ batch_id: "a", status: "pending", quantity: 40 }, { batch_id: "a", status: "pending", quantity: 30 }, { batch_id: "b", status: "pending", quantity: 10 }];
 const result = calculateDemand(batches, orders, now); assert.equal(result.pendingPlants, 80); assert.equal(result.shortage, 20);
});
