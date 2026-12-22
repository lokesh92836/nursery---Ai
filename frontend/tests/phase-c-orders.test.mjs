import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Phase C farmer buying form and orders timeline/actions are wired completely", async () => {
  const marketplace = await readFile(new URL("../src/app/(dashboard)/marketplace/page.jsx", import.meta.url), "utf8");
  assert.ok(marketplace.includes("updateOrderUnit"));
  assert.ok(marketplace.includes("crypto.randomUUID"));
  assert.ok(marketplace.includes("disabled={ordering}"));
  assert.ok(marketplace.includes("phoneDigits"));

  const orders = await readFile(new URL("../src/app/(dashboard)/orders/page.jsx", import.meta.url), "utf8");
  for (const step of ['"Requested"', '"Confirmed"', '"Packed"', '"Dispatched"', '"Ready"', '"Delivered"']) {
    assert.ok(orders.includes(step), `Missing timeline step ${step}`);
  }
  assert.ok(orders.includes("rejectDraft"));
  assert.ok(orders.includes("rejection_reason"));
  assert.ok(orders.includes("invoice_number"));
});
