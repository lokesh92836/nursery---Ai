import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const forecastSource = await readFile(new URL("../src/features/nursery/demand-forecast.js", import.meta.url), "utf8");
const { calculateMultiSeasonDemand } = await import(
  `data:text/javascript;base64,${Buffer.from(forecastSource).toString("base64")}`
);

test("calculateMultiSeasonDemand aggregates multi-year Kharif/Rabi/Zaid demand and suggests lead-time sowing quantities", () => {
  const now = Date.parse("2026-06-10T00:00:00Z");
  const batches = [
    { id: "b1", crop: "Tomato", status: "active", plant_count: 200, is_sample: false },
    { id: "b2", crop: "Tomato", status: "closed", plant_count: 0, is_sample: false },
    { id: "sample", crop: "Tomato", status: "active", plant_count: 99999, is_sample: true },
  ];
  const nurseryOrders = [
    { batch_id: "b2", status: "fulfilled", quantity: 500, created_at: "2025-07-05T00:00:00Z", updated_at: "2025-07-10T00:00:00Z" },
    { batch_id: "b2", status: "fulfilled", quantity: 700, created_at: "2026-07-02T00:00:00Z", updated_at: "2026-07-08T00:00:00Z" },
    { batch_id: "sample", status: "fulfilled", quantity: 50000, created_at: "2026-07-01T00:00:00Z", updated_at: "2026-07-05T00:00:00Z" },
  ];
  const mpOrders = [
    { batch_id: "b2", crop: "Chilli", status: "delivered", plants: 300, created_at: "2025-08-01T00:00:00Z", updated_at: "2025-08-12T00:00:00Z" },
  ];

  const result = calculateMultiSeasonDemand(batches, nurseryOrders, mpOrders, now);
  assert.equal(result.totalHistoricalFulfilled, 1500);
  assert.equal(result.activePlants, 200);
  const jul = result.monthlyComparison.find((m) => m.month === "Jul");
  assert.equal(jul.priorYear, 500);
  assert.equal(jul.currentYear, 700);
  const kharif = result.seasonalSummary.find((s) => s.season.startsWith("Kharif"));
  assert.equal(kharif.total, 1500);
  const tomatoSug = result.sowingSuggestions.find((s) => s.crop === "Tomato");
  assert.ok(tomatoSug.suggestedSowQuantity > 0);
  assert.equal(tomatoSug.leadDays, 28);
});

test("Phase 5 pages include Razorpay payments, PDF invoices, tracking stages, enquiry chat, reviews, and wishlist", async () => {
  const ordersPage = await readFile(new URL("../src/app/(dashboard)/orders/page.jsx", import.meta.url), "utf8");
  assert.ok(ordersPage.includes("createPaymentOrder"));
  assert.ok(ordersPage.includes("downloadOrderInvoiceBlob"));
  assert.ok(ordersPage.includes("updateMarketplaceOrderTracking"));
  assert.ok(ordersPage.includes("EnquiryThread"));
  assert.ok(ordersPage.includes("createOrderReview"));

  const marketplacePage = await readFile(new URL("../src/app/(dashboard)/marketplace/page.jsx", import.meta.url), "utf8");
  assert.ok(marketplacePage.includes("followWishlist"));
  assert.ok(marketplacePage.includes("listRestockAlerts"));

  const forecastPage = await readFile(new URL("../src/app/(dashboard)/forecasting/page.jsx", import.meta.url), "utf8");
  assert.ok(forecastPage.includes("calculateMultiSeasonDemand"));
  assert.ok(forecastPage.includes("Year-over-Year"));
});
