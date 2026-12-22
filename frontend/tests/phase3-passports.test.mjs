import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("passport/[token] page uses live passport APIs and removes hardcoded demo batches", async () => {
  const source = await readFile(new URL("../src/app/passport/[token]/page.jsx", import.meta.url), "utf8");
  assert.ok(!source.includes("DEMO_BATCHES"), "DEMO_BATCHES must not be used in live passport page");
  assert.ok(!source.includes("DEMO_TIMELINE"), "DEMO_TIMELINE must not be used in live passport page");
  assert.ok(source.includes("getPublicPassport"), "passport page must fetch getPublicPassport");
  assert.ok(source.includes("verifyPublicPassport"), "passport page must verify via verifyPublicPassport");
  assert.ok(source.includes("/nurseries/"), "passport page must link to public nursery profile");
});

test("public nursery profile page and offline tray-label page are configured", async () => {
  const nurseryProfile = await readFile(new URL("../src/app/nurseries/[publicId]/page.jsx", import.meta.url), "utf8");
  assert.ok(nurseryProfile.includes("getPublicNursery"));
  assert.ok(nurseryProfile.includes("QRCode.toDataURL"));
  assert.ok(nurseryProfile.includes("Verified Nursery"));

  const trayLabel = await readFile(new URL("../src/app/tray-label/page.jsx", import.meta.url), "utf8");
  assert.ok(trayLabel.includes("window.location.hash"));

  const apiClient = await readFile(new URL("../src/lib/api-client.js", import.meta.url), "utf8");
  assert.ok(apiClient.includes("/api/v1/passports/"));
  assert.ok(apiClient.includes("/api/v1/marketplace/nurseries/"));
});
