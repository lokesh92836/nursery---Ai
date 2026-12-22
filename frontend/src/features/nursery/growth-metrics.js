const DAY = 86400000;
function dateValue(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : null;
}
export function localToday(now = new Date()) { return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}-${String(now.getDate()).padStart(2,"0")}`; }
export function growthMetrics(batch, today = localToday()) {
  const sowing = dateValue(batch.sowing_date), ready = dateValue(batch.expected_ready_date), current = dateValue(today);
  const age = sowing !== null && current !== null ? Math.round((current - sowing) / DAY) : null;
  const daysToReady = ready !== null && current !== null ? Math.round((ready - current) / DAY) : null;
  const validWindow = sowing !== null && ready !== null && ready > sowing;
  const progress = validWindow && current !== null ? Math.max(0, Math.min(100, Math.round((current - sowing) / (ready - sowing) * 100))) : null;
  const germination = Number.isFinite(batch.seed_quantity) && batch.seed_quantity > 0 && Number.isFinite(batch.germinated_count) ? 100 * batch.germinated_count / batch.seed_quantity : null;
  return { age, daysToReady, progress, germination, invalidWindow: ready !== null && sowing !== null && ready <= sowing };
}
export function countHistory(records) {
  return records.filter(item => item.current && Number.isFinite(item.current.plant_count) && Number.isFinite(item.current.germinated_count) && Number.isFinite(Date.parse(item.changed_at))).map(item => ({ id: item.id, changedAt: item.changed_at, plants: item.current.plant_count, germinated: item.current.germinated_count, order: !!item.order_id })).sort((a,b) => Date.parse(a.changedAt) - Date.parse(b.changedAt));
}
