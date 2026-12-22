const number = value => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;

export function nurseryInsights(batches, spaces, marketplaceOrders, now = new Date()) {
  const months = Array.from({ length: 6 }, (_, i) => {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5 + i, 1));
    return { key: date.toISOString().slice(0, 7), label: date.toLocaleString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" }), seeds: 0, batches: 0, requests: 0 };
  });
  const lookup = new Map(months.map(month => [month.key, month]));
  for (const batch of batches) {
    const month = lookup.get(String(batch.sowing_date || "").slice(0, 7));
    if (month) { month.seeds += number(batch.seed_quantity); month.batches += 1; }
  }
  for (const order of marketplaceOrders || []) {
    const month = lookup.get(String(order.created_at || "").slice(0, 7));
    if (month) month.requests += 1;
  }
  const ready = batches.filter(batch => batch.growth_stage === "ready").reduce((sum, batch) => sum + number(batch.plant_count), 0);
  const stages = ["sown", "germination", "seedling", "ready"].map(stage => ({ name: stage[0].toUpperCase() + stage.slice(1), batches: batches.filter(batch => batch.growth_stage === stage).length }));
  const capacity = spaces.map(space => ({ id: space.id, name: space.name, occupied: number(space.occupied), capacity: number(space.capacity), available: Math.max(0, number(space.capacity) - number(space.occupied)) })).sort((a, b) => (b.capacity ? b.occupied / b.capacity : 0) - (a.capacity ? a.occupied / a.capacity : 0));
  const pending = marketplaceOrders?.filter(order => order.status === "requested").length ?? null;
  const unpaid = marketplaceOrders?.filter(order => ["unpaid", "failed", "processing"].includes(order.payment_status) && ["requested", "confirmed", "ready"].includes(order.status)).length ?? null;
  const requestStatuses = ["requested", "confirmed", "ready", "delivered", "cancelled", "rejected"].map(status => ({ name: status[0].toUpperCase() + status.slice(1), count: marketplaceOrders?.filter(order => order.status === status).length ?? 0 }));
  return { months, ready, stages, capacity, pending, unpaid, requestStatuses };
}
