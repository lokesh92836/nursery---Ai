import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Farmer Marketplace, Request modal, My Requests, and Nursery badges implement end-to-end flow", async () => {
  const card = await readFile(new URL("../src/features/nursery/marketplace-card.jsx", import.meta.url), "utf8");
  assert.ok(card.includes("Request this plant"));
  assert.ok(card.includes("canRequest = true"));

  const market = await readFile(new URL("../src/app/(dashboard)/marketplace/page.jsx", import.meta.url), "utf8");
  assert.ok(market.includes("canRequest={!isOwner}"));
  assert.ok(market.includes("pay_at_nursery"));
  assert.ok(market.includes("Pay at nursery"));
  assert.ok(market.includes("Pay online"));
  assert.ok(market.includes("Delivery to farm"));
  assert.ok(market.includes("DemoPaymentModal"));
  assert.ok(market.includes("Request placed"));
  assert.ok(market.includes("View My Requests"));
  assert.ok(market.includes("Download Receipt"));

  const ordersPage = await readFile(new URL("../src/app/(dashboard)/orders/page.jsx", import.meta.url), "utf8");
  assert.ok(ordersPage.includes("My Requests"));
  assert.ok(ordersPage.includes("My Plant Requests"));
  assert.ok(ordersPage.includes("o.req_id"));
  assert.ok(ordersPage.includes("Select payment mode"));
  assert.ok(ordersPage.includes("Offline — pay at nursery"));
  assert.ok(ordersPage.includes("Download receipt"));
  assert.ok(ordersPage.includes("Cash collected &amp; complete handover"));
  assert.ok(ordersPage.includes("cash_collected: true"));
  assert.ok(ordersPage.includes("Payment method:"));
  assert.ok(ordersPage.includes("Payment status:"));
  assert.ok(ordersPage.includes("invalidateDomainQueries"));

  const apiClientSource = await readFile(new URL("../src/lib/api-client.js", import.meta.url), "utf8");
  assert.ok(apiClientSource.includes("switchToPayAtNursery"));
  assert.ok(apiClientSource.includes("downloadOrderReceiptBlob"));
});
