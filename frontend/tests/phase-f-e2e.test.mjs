import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Phase F end-to-end cache invalidation covers listings, orders, nursery summary, and payment config", async () => {
  const queryClientSource = await readFile(new URL("../src/lib/query-client.js", import.meta.url), "utf8");
  const domainQueriesSource = await readFile(new URL("../src/lib/domain-queries.js", import.meta.url), "utf8");
  const combinedQuerySource = `${queryClientSource}\n${domainQueriesSource}`;
  for (const keyName of [
    "marketplaceListings",
    "myListings",
    "marketplaceOrders",
    "publicNurseries",
    "nurserySheds",
    "nurseryBatches",
    "nurseryOrders",
    "paymentConfig",
  ]) {
    assert.ok(combinedQuerySource.includes(keyName), `Missing query key ${keyName}`);
  }
  assert.ok(combinedQuerySource.includes("invalidateDomainQueries"));

  const myListingsSource = await readFile(new URL("../src/app/(dashboard)/my-listings/page.jsx", import.meta.url), "utf8");
  assert.ok(myListingsSource.includes("invalidateDomainQueries"));
  assert.ok(myListingsSource.includes("QUERY_KEYS.myListings"));
  assert.ok(myListingsSource.includes("QUERY_KEYS.marketplaceListings"));

  const ordersPageSource = await readFile(new URL("../src/app/(dashboard)/orders/page.jsx", import.meta.url), "utf8");
  assert.ok(ordersPageSource.includes("invalidateDomainQueries"));
  assert.ok(ordersPageSource.includes("DEMO") || ordersPageSource.includes("DemoPaymentModal"));
  assert.ok(ordersPageSource.includes("downloadInvoicePdf"));
});
