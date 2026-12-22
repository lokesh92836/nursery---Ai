const DAY_MS = 86400000;
const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const CROP_LEAD_DAYS = {
  tomato: 28,
  chilli: 35,
  pepper: 35,
  brinjal: 30,
  cauliflower: 28,
  cabbage: 28,
  onion: 45,
  watermelon: 18,
  muskmelon: 18,
  cucumber: 16,
  marigold: 25,
  papaya: 45,
};

function seasonForMonth(monthIndex) {
  if (monthIndex >= 5 && monthIndex <= 8) return "Kharif (Jun-Sep)";
  if (monthIndex >= 9 || monthIndex <= 1) return "Rabi (Oct-Feb)";
  return "Zaid (Mar-May)";
}

export function calculateDemand(batches, orders, now = Date.now()) {
  const live = batches.filter(batch => !batch.is_sample);
  const byId = new Map(live.map(batch => [batch.id, batch]));
  const active = live.filter(batch => batch.status === "active");
  const sampleIds = new Set(batches.filter(batch => batch.is_sample).map(batch => batch.id));
  const validOrders = orders.filter(order => !sampleIds.has(order.batch_id) && Number.isFinite(order.quantity) && order.quantity > 0);
  const pending = validOrders.filter(order => order.status === "pending");
  const pendingByBatch = new Map();
  pending.forEach(order => pendingByBatch.set(order.batch_id, (pendingByBatch.get(order.batch_id) || 0) + order.quantity));
  const coverage = [...pendingByBatch].map(([id, quantity]) => { const batch = byId.get(id); const available = batch?.status === "active" ? batch.plant_count || 0 : 0; return { id, batch, pending: quantity, available, shortage: Math.max(0, quantity - available) }; });
  const period = [0, 0, 0]; let unassigned = 0, fulfilledCount = 0;
  const crops = new Map();
  for (const order of validOrders) {
    if (order.status !== "fulfilled") continue;
    const time = Date.parse(order.updated_at), age = now - time;
    if (!Number.isFinite(time) || age < 0 || age >= 90 * DAY_MS) continue;
    const bucket = 2 - Math.floor(age / (30 * DAY_MS)); period[bucket] += order.quantity; fulfilledCount++;
    const batch = byId.get(order.batch_id);
    if (batch?.crop) crops.set(batch.crop, (crops.get(batch.crop) || 0) + order.quantity); else unassigned += order.quantity;
  }
  const dates = validOrders.map(order => Date.parse(order.created_at)).filter(time => Number.isFinite(time) && time <= now);
  const earliest = dates.length ? Math.min(...dates) : null;
  const historySpan = earliest === null ? 0 : Math.floor((now - earliest) / DAY_MS);
  const readyForEstimate = historySpan >= 90 && fulfilledCount >= 2;
  return {
    activePlants: active.reduce((sum,batch) => sum + (batch.plant_count || 0), 0),
    readyPlants: active.filter(batch => batch.growth_stage === "ready").reduce((sum,batch) => sum + (batch.plant_count || 0), 0),
    pendingPlants: pending.reduce((sum,order) => sum + order.quantity, 0),
    shortage: coverage.reduce((sum,item) => sum + item.shortage, 0), coverage,
    recentFulfilled: period.reduce((a,b) => a+b, 0), fulfilledCount, historySpan,
    estimate: readyForEstimate ? Math.round(period.reduce((a,b) => a+b, 0) / 3) : null,
    periods: [{ label: "Days 90-61", plants: period[0] }, { label: "Days 60-31", plants: period[1] }, { label: "Last 30 days", plants: period[2] }],
    crops: [...crops].map(([crop, plants]) => ({ crop, plants })).sort((a,b) => b.plants - a.plants),
    unassigned, sampleExcluded: batches.length - live.length,
  };
}

export function calculateMultiSeasonDemand(batches, nurseryOrders = [], marketplaceOrders = [], now = Date.now()) {
  const base = calculateDemand(batches, nurseryOrders, now);
  const liveBatches = batches.filter(batch => !batch.is_sample);
  const sampleIds = new Set(batches.filter(batch => batch.is_sample).map(batch => batch.id));
  const byId = new Map(liveBatches.map(batch => [batch.id, batch]));

  const fulfilledEvents = [];
  for (const order of nurseryOrders) {
    if (order.status !== "fulfilled" || sampleIds.has(order.batch_id) || !(order.quantity > 0)) continue;
    const ms = Date.parse(order.updated_at || order.created_at);
    if (!Number.isFinite(ms)) continue;
    const batch = byId.get(order.batch_id);
    fulfilledEvents.push({
      crop: batch?.crop || "Other",
      plants: Number(order.quantity),
      ms,
    });
  }
  for (const order of marketplaceOrders) {
    if (order.status !== "delivered" || sampleIds.has(order.batch_id) || !(order.plants > 0)) continue;
    const ms = Date.parse(order.updated_at || order.created_at);
    if (!Number.isFinite(ms)) continue;
    fulfilledEvents.push({
      crop: order.crop || byId.get(order.batch_id)?.crop || "Other",
      plants: Number(order.plants),
      ms,
    });
  }

  const refDate = new Date(now);
  const currentYear = refDate.getUTCFullYear();
  const priorYear = currentYear - 1;

  const monthlyComparison = MONTH_LABELS.map((label) => ({
    month: label,
    currentYear: 0,
    priorYear: 0,
    allYears: 0,
  }));
  const seasonStats = new Map([
    ["Kharif (Jun-Sep)", { season: "Kharif (Jun-Sep)", currentYear: 0, priorYear: 0, total: 0 }],
    ["Rabi (Oct-Feb)", { season: "Rabi (Oct-Feb)", currentYear: 0, priorYear: 0, total: 0 }],
    ["Zaid (Mar-May)", { season: "Zaid (Mar-May)", currentYear: 0, priorYear: 0, total: 0 }],
  ]);

  const upcomingMonth1 = (refDate.getUTCMonth() + 1) % 12;
  const upcomingMonth2 = (refDate.getUTCMonth() + 2) % 12;
  const upcomingDemandByCrop = new Map();

  for (const ev of fulfilledEvents) {
    const dt = new Date(ev.ms);
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth();
    const slot = monthlyComparison[m];
    slot.allYears += ev.plants;
    if (y === currentYear) slot.currentYear += ev.plants;
    else if (y === priorYear) slot.priorYear += ev.plants;

    const sName = seasonForMonth(m);
    const sObj = seasonStats.get(sName);
    sObj.total += ev.plants;
    if (y === currentYear) sObj.currentYear += ev.plants;
    else if (y === priorYear) sObj.priorYear += ev.plants;

    if (m === upcomingMonth1 || m === upcomingMonth2) {
      const key = ev.crop.trim();
      upcomingDemandByCrop.set(key, (upcomingDemandByCrop.get(key) || 0) + ev.plants);
    }
  }

  const activeByCrop = new Map();
  for (const b of liveBatches) {
    if (b.status !== "active") continue;
    const key = (b.crop || "").trim();
    if (!key) continue;
    activeByCrop.set(key, (activeByCrop.get(key) || 0) + (b.plant_count || 0));
  }

  const yearsSeen = Math.max(1, new Set(fulfilledEvents.map(ev => new Date(ev.ms).getUTCFullYear())).size);
  const allCropNames = new Set([...upcomingDemandByCrop.keys(), ...activeByCrop.keys()]);
  const sowingSuggestions = [...allCropNames]
    .map((crop) => {
      const projected = Math.round((upcomingDemandByCrop.get(crop) || 0) / yearsSeen);
      const currentActive = activeByCrop.get(crop) || 0;
      const gap = Math.max(0, projected - currentActive);
      const leadDays = CROP_LEAD_DAYS[crop.toLowerCase()] || 30;
      const targetReadyMs = now + (45 * DAY_MS);
      const sowByDate = new Date(targetReadyMs - leadDays * DAY_MS).toISOString().slice(0, 10);
      return {
        crop,
        leadDays,
        projectedUpcomingDemand: projected,
        currentActivePlants: currentActive,
        suggestedSowQuantity: gap,
        suggestedSowStart: sowByDate,
      };
    })
    .filter((item) => item.projectedUpcomingDemand > 0 || item.currentActivePlants > 0)
    .sort((a, b) => b.suggestedSowQuantity - a.suggestedSowQuantity || b.projectedUpcomingDemand - a.projectedUpcomingDemand);

  return {
    ...base,
    currentYear,
    priorYear,
    totalHistoricalFulfilled: fulfilledEvents.reduce((sum, ev) => sum + ev.plants, 0),
    monthlyComparison,
    seasonalSummary: [...seasonStats.values()].map(s => ({
      ...s,
      yoyChangePct: s.priorYear > 0 ? Math.round(((s.currentYear - s.priorYear) / s.priorYear) * 100) : null,
    })),
    sowingSuggestions,
  };
}
