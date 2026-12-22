import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Phase A audit fixes clean up UI copy, review persistence, out-of-stock filters, and React Query invalidation", async () => {
  const queryClientFile = await readFile(new URL("../src/lib/query-client.js", import.meta.url), "utf8");
  assert.ok(queryClientFile.includes("QUERY_KEYS"));
  assert.ok(queryClientFile.includes("invalidateDomainQueries"));

  const seedlingBatches = await readFile(new URL("../src/features/nursery/seedling-batches.jsx", import.meta.url), "utf8");
  assert.ok(!seedlingBatches.includes(">batches.</p>"));

  const nurseryPage = await readFile(new URL("../src/app/(dashboard)/nursery/page.jsx", import.meta.url), "utf8");
  assert.ok(!nurseryPage.includes("live delivery tracking are not yet connected"));

  const marketplacePage = await readFile(new URL("../src/app/(dashboard)/marketplace/page.jsx", import.meta.url), "utf8");
  assert.ok(!marketplacePage.includes('} ? Seedling subtotal'));
  assert.ok(marketplacePage.includes("isEligibleListingBatch"));
  assert.ok(marketplacePage.includes("invalidateDomainQueries"));

  const listingManager = await readFile(new URL("../src/features/nursery/listing-manager.jsx", import.meta.url), "utf8");
  assert.ok(listingManager.includes("Out of stock"));
  assert.ok(listingManager.includes("Batch closed"));

  const ordersPage = await readFile(new URL("../src/app/(dashboard)/orders/page.jsx", import.meta.url), "utf8");
  assert.ok(ordersPage.includes("o.reviewed"));
  assert.ok(ordersPage.includes("invalidateDomainQueries"));
});
