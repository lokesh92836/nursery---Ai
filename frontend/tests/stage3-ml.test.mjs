import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Stage 3 expert review page is live without DemoModuleNotice and growth/forecasting surface ML outputs", async () => {
  const expertSrc = await readFile(new URL("../src/app/(dashboard)/expert/page.jsx", import.meta.url), "utf8");
  assert.ok(!expertSrc.includes("DemoModuleNotice"));
  assert.ok(expertSrc.includes("listExpertReviews"));
  assert.ok(expertSrc.includes("decideExpertReview"));

  const growthSrc = await readFile(new URL("../src/app/(dashboard)/ai/growth/page.jsx", import.meta.url), "utf8");
  assert.ok(growthSrc.includes("feature_contributions"));
  assert.ok(growthSrc.includes("model_version"));

  const forecastSrc = await readFile(new URL("../src/app/(dashboard)/forecasting/page.jsx", import.meta.url), "utf8");
  assert.ok(forecastSrc.includes("getMlDemandForecast"));
  assert.ok(forecastSrc.includes("mape_pct"));

  const scanSrc = await readFile(new URL("../src/app/(dashboard)/ai/plant-scan/page.jsx", import.meta.url), "utf8");
  assert.ok(scanSrc.includes("escalateExpertReview"));
});
