import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../src/features/nursery/dashboard-insights.js", import.meta.url), "utf8");
const { nurseryInsights } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

test("groups sowing and requests by month and summarizes current records", () => {
  const batches = [{ sowing_date: "2026-11-01", seed_quantity: 100, plant_count: 75, growth_stage: "ready" }, { sowing_date: "2026-12-01", seed_quantity: 50, plant_count: 30, growth_stage: "sown" }];
  const spaces = [{ id: "a", name: "House A", capacity: 100, occupied: 90 }];
  const orders = [{ created_at: "2026-12-03T10:00:00Z", status: "requested", payment_status: "unpaid" }, { created_at: "2026-11-03T10:00:00Z", status: "delivered", payment_status: "paid" }];
  const result = nurseryInsights(batches, spaces, orders, new Date("2026-12-18T00:00:00Z"));
  assert.equal(result.months[4].seeds, 100);
  assert.equal(result.months[5].requests, 1);
  assert.equal(result.ready, 75);
  assert.equal(result.capacity[0].available, 10);
  assert.equal(result.pending, 1);
  assert.equal(result.unpaid, 1);
  assert.equal(result.requestStatuses.find(status => status.name === "Delivered").count, 1);
});

test("distinguishes unavailable marketplace data from zero requests", () => {
  assert.equal(nurseryInsights([], [], null).pending, null);
  assert.equal(nurseryInsights([], [], []).pending, 0);
});
