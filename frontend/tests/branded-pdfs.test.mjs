import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Branded PDF suite UI, logo badge, and all PDF download endpoints are wired", async () => {
  const reportsSrc = await readFile(new URL("../src/app/(dashboard)/reports/page.jsx", import.meta.url), "utf8");
  assert.ok(reportsSrc.includes("/icons/icon-192.png"));
  assert.ok(reportsSrc.includes("Download All PDFs"));
  assert.ok(reportsSrc.includes("downloadNurserySummaryPdfBlob"));
  assert.ok(reportsSrc.includes("downloadBatchTraceabilityPdfBlob"));
  assert.ok(reportsSrc.includes("downloadCarbonEstimatePdfBlob"));
  assert.ok(reportsSrc.includes("downloadSchemeReadinessPdfBlob"));

  const passportSrc = await readFile(new URL("../src/app/passport/[token]/page.jsx", import.meta.url), "utf8");
  assert.ok(passportSrc.includes("downloadPassportCertificatePdfBlob"));

  const fertSrc = await readFile(new URL("../src/app/(dashboard)/fertilizers/page.jsx", import.meta.url), "utf8");
  assert.ok(fertSrc.includes("downloadFertigationPdfBlob"));

  const schemesSrc = await readFile(new URL("../src/app/(dashboard)/schemes/page.jsx", import.meta.url), "utf8");
  assert.ok(schemesSrc.includes("downloadSchemeReadinessPdfBlob"));

  const seedlingsSrc = await readFile(new URL("../src/features/nursery/seedling-batches.jsx", import.meta.url), "utf8");
  assert.ok(seedlingsSrc.includes("downloadBatchTraceabilityPdfBlob"));
});
