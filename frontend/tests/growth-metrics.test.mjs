import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const source = await readFile(new URL("../src/features/nursery/growth-metrics.js", import.meta.url), "utf8");
const { growthMetrics, countHistory } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
test("uses recorded counts and dates for a calendar timeline", () => {
  const result = growthMetrics({ sowing_date: "2026-01-01", expected_ready_date: "2026-01-21", seed_quantity: 100, germinated_count: 75 }, "2026-01-11");
  assert.deepEqual(result, { age: 10, daysToReady: 10, progress: 50, germination: 75, invalidWindow: false });
  assert.equal(growthMetrics({ sowing_date: "2026-01-01", expected_ready_date: "2026-01-21", seed_quantity: 100, germinated_count: 75 }, "2026-02-01").progress, 100);
});
test("handles missing and invalid dates without inventing a forecast", () => {
  assert.equal(growthMetrics({ sowing_date: "2026-01-01", seed_quantity: 0 }, "2026-01-02").germination, null);
  assert.equal(growthMetrics({ sowing_date: "2026-02-30", expected_ready_date: "2026-03-10" }, "2026-03-01").progress, null);
  assert.equal(growthMetrics({ sowing_date: "2026-02-03", expected_ready_date: "2026-02-01" }, "2026-02-02").invalidWindow, true);
});
test("history sorts recorded counts and identifies order updates", () => {
  const history = countHistory([{ id: "b", changed_at: "2026-01-02T00:00:00Z", current: { plant_count: 5, germinated_count: 8 }, order_id: "o1" }, { id: "a", changed_at: "2026-01-01T00:00:00Z", current: { plant_count: 8, germinated_count: 8 } }, { id: "bad", changed_at: "bad", current: {} }]);
  assert.deepEqual(history.map(row => row.id), ["a", "b"]);
  assert.equal(history[1].order, true);
});
