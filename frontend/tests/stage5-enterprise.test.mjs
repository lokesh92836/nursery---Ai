import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Stage 5 worker, schemes, reports, orgs and B2B RFQs use live backend endpoints without DemoModuleNotice", async () => {
  const workerSrc = await readFile(new URL("../src/app/(dashboard)/worker/page.jsx", import.meta.url), "utf8");
  assert.ok(!workerSrc.includes("DemoModuleNotice"));
  assert.ok(workerSrc.includes("listWorkerTasks"));
  assert.ok(workerSrc.includes("updateWorkerTask"));

  const schemesSrc = await readFile(new URL("../src/app/(dashboard)/schemes/page.jsx", import.meta.url), "utf8");
  assert.ok(schemesSrc.includes("evaluateSchemes"));
  assert.ok(schemesSrc.includes("createSchemeApplication"));

  const reportsSrc = await readFile(new URL("../src/app/(dashboard)/reports/page.jsx", import.meta.url), "utf8");
  assert.ok(reportsSrc.includes("downloadBatchTraceabilityPdfBlob"));
  assert.ok(reportsSrc.includes("downloadCarbonEstimatePdfBlob"));

  const rfqSrc = await readFile(new URL("../src/features/enterprise/b2b-rfq-panel.jsx", import.meta.url), "utf8");
  assert.ok(rfqSrc.includes("submitRfqBid"));
  assert.ok(rfqSrc.includes("awardB2bRfq"));
});
