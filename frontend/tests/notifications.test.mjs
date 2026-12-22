import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const source = await readFile(new URL("../src/features/notifications/build-notifications.js", import.meta.url), "utf8");
const { buildNotifications } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
const today = new Date("2026-12-13T12:00:00+05:30");

test("derives order, planting, capacity and seed alerts without sample batches", () => {
  const data = {
    orders: [{id:"o1", status:"requested", crop:"Tomato", variety:"A", plants:20, farmer_name:"Farmer", updated_at:"2026-12-13T01:00:00Z"}],
    spaces: [{id:"s1", name:"House 1", capacity:100, occupied:100, created_at:"2026-12-12T01:00:00Z"}],
    batches: [{id:"b1", shed_id:"s1", crop:"Tomato", variety:"A", section:"A", status:"active", growth_stage:"seedling", expected_ready_date:"2026-12-12", created_at:"2026-12-12T01:00:00Z"}, {id:"b2", is_sample:true, status:"active", growth_stage:"ready"}],
    seeds: [{id:"l1", crop:"Chilli", variety:"B", quantity:2, unit:"seeds", low_stock_threshold:3}], issues: [],
  };
  const alerts = buildNotifications(data, "nursery", today);
  assert.ok(alerts.some(item => item.id.startsWith("order:o1:requested")));
  assert.ok(alerts.some(item => item.id.startsWith("batch-created:b1")));
  assert.ok(alerts.some(item => item.id.startsWith("batch-due:b1")));
  assert.ok(alerts.some(item => item.id.startsWith("space-full:s1")));
  assert.ok(alerts.some(item => item.id.startsWith("seed-low:l1")));
  assert.ok(!alerts.some(item => item.id.includes("b2")));
});

test("farmer alerts contain only their supplied marketplace orders", () => {
  const alerts = buildNotifications({ orders: [{ id:"x", status:"ready", crop:"Okra", variety:"A", plants:10, updated_at:"2026-12-13T01:00:00Z" }], seeds:[{id:"secret", quantity:0}] }, "farmer", today);
  assert.equal(alerts.length, 1);
  assert.match(alerts[0].title, /ready for handover/);
  assert.equal(alerts[0].href, "/orders");
});

test("saved events use server read state and link to their real operation without duplicate order summaries", () => {
  const alerts = buildNotifications({
    orders: [{ id: "o1", status: "requested", crop: "Tomato", updated_at: "2026-12-13T01:00:00Z" }],
    alerts: [{ id: "a1", type: "order_requested", title: "Order received", read: true }, { id: "a2", type: "plant_request_created", route: "/plant-requests", title: "Plant request", read: false }],
  }, "nursery", today);
  assert.equal(alerts.length, 2);
  assert.equal(alerts.find(item => item.id === "alert:a1").serverRead, true);
  assert.equal(alerts.find(item => item.id === "alert:a2").href, "/plant-requests");
  assert.equal(alerts.find(item => item.id === "alert:a2").serverRead, false);
});
