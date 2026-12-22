import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Stage 2 passport viewer and batch details expose Merkle anchoring status and action", async () => {
  const passportPage = await readFile(new URL("../src/app/passport/[token]/page.jsx", import.meta.url), "utf8");
  assert.ok(passportPage.includes("Anchored On-Chain"));
  assert.ok(passportPage.includes("merkle_root"));
  assert.ok(passportPage.includes("tx_hash"));

  const batchPanel = await readFile(new URL("../src/features/nursery/seedling-batches.jsx", import.meta.url), "utf8");
  assert.ok(batchPanel.includes("anchorPassports"));

  const apiClientSrc = await readFile(new URL("../src/lib/api-client.js", import.meta.url), "utf8");
  assert.ok(apiClientSrc.includes("/api/v1/passports/anchor/run"));
});
