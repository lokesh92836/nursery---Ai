import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const permSrc = await readFile(new URL("../src/lib/permissions.js", import.meta.url), "utf8");
const { getNavForRole } = await import(`data:text/javascript;base64,${Buffer.from(permSrc).toString("base64")}`);

test("Stage 1 enables live soil, fertigation, and crop recommendations for farmer and nursery", () => {
  const farmerHrefs = getNavForRole("farmer").map((i) => i.href);
  const nurseryHrefs = getNavForRole("nursery").map((i) => i.href);
  for (const route of ["/soil", "/fertilizers", "/crops/recommend"]) {
    assert.ok(farmerHrefs.includes(route), `farmer should see ${route}`);
    assert.ok(nurseryHrefs.includes(route), `nursery should see ${route}`);
  }
});

test("Stage 1 soil, fertilizers, and crop recommend pages use live agronomy endpoints without DemoModuleNotice", async () => {
  for (const rel of [
    "../src/app/(dashboard)/soil/page.jsx",
    "../src/app/(dashboard)/fertilizers/page.jsx",
    "../src/app/(dashboard)/crops/recommend/page.jsx",
  ]) {
    const content = await readFile(new URL(rel, import.meta.url), "utf8");
    assert.ok(!content.includes("DemoModuleNotice"), `${rel} should no longer render DemoModuleNotice`);
  }
  const apiSrc = await readFile(new URL("../src/lib/api-client.js", import.meta.url), "utf8");
  for (const fn of ["listSoilTests", "extractSoilReport", "createSoilTest", "calculateFertigation", "saveFertigationPlan", "recommendCrops"]) {
    assert.ok(apiSrc.includes(fn), `api-client missing ${fn}`);
  }
});
