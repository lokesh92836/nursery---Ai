import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const seedCsvSource = await readFile(new URL("../src/features/nursery/seed-lot-csv.js", import.meta.url), "utf8");
const seedCsvUri = `data:text/javascript;base64,${Buffer.from(seedCsvSource).toString("base64")}`;
const seedlingCsvSource = (await readFile(new URL("../src/features/nursery/seedling-csv.js", import.meta.url), "utf8"))
  .replace('from "@/features/nursery/seed-lot-csv"', `from "${seedCsvUri}"`);
const { parseCombinedSeedlingCsv } = await import(
  `data:text/javascript;base64,${Buffer.from(seedlingCsvSource).toString("base64")}`
);

const cropCsvSource = (await readFile(new URL("../src/features/farmer/crop-csv.js", import.meta.url), "utf8"))
  .replace('from "@/features/nursery/seed-lot-csv"', `from "${seedCsvUri}"`);
const { parseCropCsv } = await import(
  `data:text/javascript;base64,${Buffer.from(cropCsvSource).toString("base64")}`
);

test("parseCombinedSeedlingCsv normalizes case-variant sections inside new growing spaces", () => {
  const csv = [
    "space,section,capacity,structure_type,crop,variety,sowing_date,seed_quantity,germinated_count,plant_count,growth_stage,status",
    "Polyhouse 8,Section A,500,polyhouse,Tomato,Arka Rakshak,2026-10-01,200,180,170,seedling,active",
    "Polyhouse 8,section a,500,polyhouse,Chilli,Teja,2026-10-02,150,130,120,seedling,active",
  ].join("\n");
  const result = parseCombinedSeedlingCsv(csv, []);
  assert.deepEqual(result.errors, []);
  assert.equal(result.newSpaces.length, 1);
  assert.deepEqual(result.newSpaces[0].payload.sections, ["Section A"]);
  assert.equal(result.batchRows.length, 2);
});

test("parseCropCsv stops validating misaligned cells when column count mismatches", () => {
  const csv = [
    "crop,status,quantity,planting_date",
    "Tomato,Planted",
  ].join("\n");
  const rows = parseCropCsv(csv, "2026-12-20");
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].errors, ["Column count does not match the header."]);
  assert.equal(rows[0].payload, null);
});

test("Verified UI and runtime bug fixes remain in place", async () => {
  const adminPage = await readFile(new URL("../src/app/(dashboard)/admin/page.jsx", import.meta.url), "utf8");
  assert.ok(adminPage.includes("<DataTable columns={auditColumns} data={audits} keyExtractor="));

  const qualityPage = await readFile(new URL("../src/app/(dashboard)/ai/quality/page.jsx", import.meta.url), "utf8");
  assert.ok(qualityPage.includes("uploaded?.file_id"));

  const offlineContext = await readFile(new URL("../src/features/offline/offline-context.jsx", import.meta.url), "utf8");
  assert.ok(offlineContext.includes("getPublicPassport(token)"));
  assert.ok(offlineContext.includes("if (!item.targetId"));

  const offlineQueue = await readFile(new URL("../src/features/offline/offline-queue.js", import.meta.url), "utf8");
  assert.ok(offlineQueue.includes("saveFallback"));
  assert.ok(offlineQueue.includes("removeFallback"));

  const myListingsPage = await readFile(new URL("../src/app/(dashboard)/my-listings/page.jsx", import.meta.url), "utf8");
  assert.ok(myListingsPage.includes("!chosen.plants_per_tray"));

  const ordersPage = await readFile(new URL("../src/app/(dashboard)/orders/page.jsx", import.meta.url), "utf8");
  assert.equal((ordersPage.match(/addEventListener\("visibilitychange"/g) || []).length, 1);
  assert.ok(ordersPage.includes('setNotice("Order is already marked paid.");\n        setBusy("");') || ordersPage.includes('setNotice("Order is already marked paid.");'));

  const nurseryProfile = await readFile(new URL("../src/app/nurseries/[publicId]/page.jsx", import.meta.url), "utf8");
  assert.ok(nurseryProfile.includes("isOwnProfile"));

  const languageCtx = await readFile(new URL("../src/features/i18n/language-context.jsx", import.meta.url), "utf8");
  assert.ok(languageCtx.includes("DICTIONARIES[language]"));
  assert.ok(languageCtx.includes("NAV_TRANSLATIONS[language]"));

  const verifyPage = await readFile(new URL("../src/app/verify/page.jsx", import.meta.url), "utf8");
  assert.ok(verifyPage.includes('url.pathname.startsWith("/passport/")'));
});
