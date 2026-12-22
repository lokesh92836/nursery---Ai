import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../src/features/farmer/dashboard-summary.js", import.meta.url), "utf8");
const { summarizeFarmerDashboard } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

test("counts only actionable requests and unreviewed delivered orders", () => {
  const crops = [{ status: "Planned" }, { status: "Planted" }, { status: "Harvested" }];
  const orders = [{ status: "ready", payment_status: "unpaid" }, { status: "confirmed", payment_status: "pay_at_nursery" }, { status: "delivered", reviewed: false }, { status: "delivered", reviewed: true }, { status: "cancelled", payment_status: "failed" }];
  const summary = summarizeFarmerDashboard(crops, orders);
  assert.equal(summary.planted.length, 1);
  assert.equal(summary.planned.length, 1);
  assert.equal(summary.open.length, 2);
  assert.equal(summary.ready.length, 1);
  assert.equal(summary.unpaid.length, 1);
  assert.equal(summary.review.length, 1);
});
