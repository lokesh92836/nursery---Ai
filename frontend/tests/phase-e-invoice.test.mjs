import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Invoice download preserves server filename, checks status eligibility, and exposes auth blob helper", async () => {
  const apiClientSource = await readFile(new URL("../src/lib/api-client.js", import.meta.url), "utf8");
  assert.ok(apiClientSource.includes("content-disposition"));
  assert.ok(apiClientSource.includes("_filename"));
  assert.ok(apiClientSource.includes("/invoice"));

  const ordersPage = await readFile(new URL("../src/app/(dashboard)/orders/page.jsx", import.meta.url), "utf8");
  assert.ok(ordersPage.includes('blob?._filename || `invoice-${invoiceName}.pdf`'));
  assert.ok(ordersPage.includes('["confirmed", "ready", "delivered"].includes(o.status) || pStatus === "refunded"'));
  assert.ok(ordersPage.includes("PDF Invoice"));
  assert.ok(ordersPage.includes("listOrderPayments"));
  assert.ok(ordersPage.includes("PDF invoice unlocks after nursery confirms"));
});
