import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const valSource = await readFile(new URL("../src/features/nursery/listing-validation.js", import.meta.url), "utf8");
const { isEligibleListingBatch, getListingStatusLabel, validateListingForm } = await import(
  `data:text/javascript;base64,${Buffer.from(valSource).toString("base64")}`
);

test("listing validation checks eligibility, status badges, decimals, minimums, and tray pricing", () => {
  const batches = [
    { id: "b1", status: "active", is_sample: false, plant_count: 100, plants_per_tray: 20 },
    { id: "b2", status: "active", is_sample: false, plant_count: 0, plants_per_tray: 20 },
    { id: "b3", status: "closed", is_sample: false, plant_count: 50, plants_per_tray: 20 },
    { id: "b4", status: "active", is_sample: true, plant_count: 50, plants_per_tray: 20 },
  ];
  const listings = [{ id: "l1", batch_id: "b1", published: true }];
  assert.equal(isEligibleListingBatch(batches[0], listings), false);
  assert.equal(isEligibleListingBatch(batches[0], listings, "b1"), true);
  assert.equal(isEligibleListingBatch(batches[1], []), false);
  assert.equal(isEligibleListingBatch(batches[2], []), false);
  assert.equal(isEligibleListingBatch(batches[3], []), false);

  assert.equal(getListingStatusLabel({ published: true }, batches[0]), "Published");
  assert.equal(getListingStatusLabel({ published: true }, batches[1]), "Out of stock");
  assert.equal(getListingStatusLabel({ published: true }, batches[2]), "Batch closed");
  assert.equal(getListingStatusLabel({ published: false }, batches[0]), "Hidden");

  assert.match(validateListingForm({ batch_id: "b1", price_per_plant: "4.123", minimum_plants: "1", contact: "9876543210" }, batches[0]), /2 decimal/);
  assert.match(validateListingForm({ batch_id: "b1", price_per_plant: "4.50", minimum_plants: "200", contact: "9876543210" }, batches[0]), /exceed available/);
  assert.match(validateListingForm({ batch_id: "b1", price_per_plant: "4.50", price_per_tray: "2.00", minimum_plants: "5", contact: "9876543210" }, batches[0]), /less than/);
  assert.equal(validateListingForm({ batch_id: "b1", price_per_plant: "4.50", price_per_tray: "80.00", minimum_plants: "10", contact: "9876543210" }, batches[0]), "");
});

test("My Listings route, Marketplace filters/pagination, and Nursery directory filters are wired", async () => {
  const myListings = await readFile(new URL("../src/app/(dashboard)/my-listings/page.jsx", import.meta.url), "utf8");
  assert.ok(myListings.includes("isEligibleListingBatch"));
  assert.ok(myListings.includes("ListingManager"));

  const marketplacePage = await readFile(new URL("../src/app/(dashboard)/marketplace/page.jsx", import.meta.url), "utf8");
  assert.ok(marketplacePage.includes("verifiedOnly"));
  assert.ok(marketplacePage.includes("deliveryOnly"));
  assert.ok(marketplacePage.includes("sortBy"));
  assert.ok(marketplacePage.includes("useBrowserLocation"));

  const nurseriesPage = await readFile(new URL("../src/app/(dashboard)/nurseries/page.jsx", import.meta.url), "utf8");
  assert.ok(nurseriesPage.includes("verifiedOnly"));
  assert.ok(nurseriesPage.includes("deliveryOnly"));
});
