export function isEligibleListingBatch(batch, existingListings = [], editingBatchId = null) {
  if (!batch) return false;
  if (batch.status !== "active" || batch.is_sample) return false;
  if (Number(batch.plant_count || 0) <= 0) return false;
  if (editingBatchId && batch.id === editingBatchId) return true;
  return !existingListings.some((listing) => listing.batch_id === batch.id);
}

export function getListingStatusLabel(listing, batch) {
  if (listing?.computed_status === "batch_closed") return "Batch closed";
  if (listing?.computed_status === "out_of_stock") return "Out of stock";
  if (listing?.computed_status === "published") return "Published";
  if (listing?.computed_status === "hidden") return "Hidden";
  if (!batch || batch.status !== "active") return "Batch closed";
  if (Number(batch.plant_count || 0) <= 0) return "Out of stock";
  return listing?.published ? "Published" : "Hidden";
}

function hasAtMostTwoDecimals(value) {
  return /^\d+(\.\d{1,2})?$/.test(String(value).trim());
}

export function validateListingForm(form, batch) {
  if (!form.batch_id) return "Select an active, in-stock batch.";
  if (!batch || batch.status !== "active" || batch.is_sample) {
    return "Only active, non-sample batches can be listed.";
  }
  const availablePlants = Number(batch.plant_count || 0);
  if (availablePlants <= 0) {
    return "Cannot list a batch with 0 available plants.";
  }
  const plantPrice = Number(form.price_per_plant);
  if (!Number.isFinite(plantPrice) || plantPrice <= 0 || !hasAtMostTwoDecimals(form.price_per_plant)) {
    return "Enter a valid price per plant (greater than 0, at most 2 decimal places).";
  }
  const minPlants = Number(form.minimum_plants);
  if (!Number.isInteger(minPlants) || minPlants < 1) {
    return "Minimum plants must be a whole number of at least 1.";
  }
  if (minPlants > availablePlants) {
    return `Minimum order (${minPlants}) cannot exceed available plants (${availablePlants}).`;
  }
  if (String(form.price_per_tray ?? "").trim() !== "") {
    if (!batch.plants_per_tray) {
      return "Record plants per tray on this batch before setting a tray price.";
    }
    const trayPrice = Number(form.price_per_tray);
    if (!Number.isFinite(trayPrice) || trayPrice <= 0 || !hasAtMostTwoDecimals(form.price_per_tray)) {
      return "Enter a valid price per tray (greater than 0, at most 2 decimal places).";
    }
    if (Number(batch.plants_per_tray) > 1 && trayPrice < plantPrice) {
      return "Price per tray cannot be less than the price per single plant.";
    }
    const maxTray = Math.round(plantPrice * Number(batch.plants_per_tray) * 1.25 * 100) / 100;
    if (trayPrice > maxTray) {
      return `Tray price is inconsistent with ${batch.plants_per_tray} plants/tray (max ₹${maxTray.toFixed(2)}).`;
    }
  }
  if (!String(form.contact || "").trim()) {
    return "Enter public contact details for farmer enquiries.";
  }
  return "";
}
