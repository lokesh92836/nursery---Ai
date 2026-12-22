import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const notifSource = await readFile(new URL("../src/features/notifications/build-notifications.js", import.meta.url), "utf8");
const { buildNotifications } = await import(
  `data:text/javascript;base64,${Buffer.from(notifSource).toString("base64")}`
);

test("admin page replaces demo audit data with live verification queue, audit logs, and stats", async () => {
  const adminPage = await readFile(new URL("../src/app/(dashboard)/admin/page.jsx", import.meta.url), "utf8");
  assert.ok(!adminPage.includes("DEMO_AUDITS"), "DEMO_AUDITS must be removed from admin page");
  assert.ok(!adminPage.includes("DemoModuleNotice"), "DemoModuleNotice must be removed from admin page");
  assert.ok(adminPage.includes("healthReady"), "healthReady check must remain on admin page");
  assert.ok(adminPage.includes("listAdminNurseries"));
  assert.ok(adminPage.includes("verifyAdminNursery"));
  assert.ok(adminPage.includes("listAdminAuditLogs"));
  assert.ok(adminPage.includes("getAdminStats"));
});

test("nursery-profile supports agriculture-documents upload and buildNotifications surfaces verification alerts", async () => {
  const profilePage = await readFile(new URL("../src/app/(dashboard)/nursery-profile/page.jsx", import.meta.url), "utf8");
  assert.ok(profilePage.includes("agriculture-documents"));
  assert.ok(profilePage.includes("document_file_ids"));

  const items = buildNotifications({
    orders: [],
    batches: [],
    spaces: [],
    seeds: [],
    issues: [],
    alerts: [],
    verification: { status: "rejected", reason: "Resubmit clear scan", updated_at: "2026-04-02T10:00:00Z" },
  }, "nursery");
  assert.equal(items.length, 1);
  assert.equal(items[0].source, "Verification");
  assert.ok(items[0].detail.includes("Resubmit clear scan"));
});
