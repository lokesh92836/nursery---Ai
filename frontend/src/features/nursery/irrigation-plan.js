export function footprint(corners) {
  if (!Array.isArray(corners) || corners.length < 3) return null;
  const lat0 = corners.reduce((sum, point) => sum + point.lat, 0) / corners.length;
  const xs = corners.map(point => point.lng * Math.cos(lat0 * Math.PI / 180)), ys = corners.map(point => -point.lat);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  if (maxX - minX < 1e-12 || maxY - minY < 1e-12) return null;
  // The plan has a 1000 x 600 viewBox; preserve the outline's relative proportions.
  const dx = maxX - minX, dy = maxY - minY, factor = Math.min(0.9 / dx, 0.9 * 0.6 / dy);
  const width = dx * factor, height = dy * factor / 0.6;
  return xs.map((x, i) => ({ x: (1 - width) / 2 + (x - minX) * factor, y: (1 - height) / 2 + (ys[i] - minY) * factor / 0.6 }));
}
export function insidePolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) { const a = polygon[i], b = polygon[j]; if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside; }
  return inside;
}
export function lineInside(start, end, polygon) {
  return Array.from({ length: 21 }, (_, i) => { const t = i / 20; return insidePolygon({ x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t }, polygon); }).every(Boolean);
}
export function waterEstimate(line) {
  const count = Number(line.emitter_count), flow = Number(line.emitter_flow_lph), minutes = Number(line.minutes_per_cycle), cycles = Number(line.cycles_per_day);
  if (![count, flow, minutes, cycles].every(Number.isFinite) || count <= 0 || flow <= 0 || minutes <= 0 || cycles <= 0) return null;
  return { perCycle: count * flow * minutes / 60, perDay: count * flow * minutes / 60 * cycles };
}

export function scheduleTimes(line) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(line.start_time || "")) return null;
  const cycles = Number(line.cycles_per_day), duration = Number(line.minutes_per_cycle), interval = Number(line.interval_minutes);
  if (!Number.isInteger(cycles) || cycles < 1 || cycles > 24 || !Number.isFinite(duration) || duration <= 0 || duration > 1440) return null;
  const [hour, minute] = line.start_time.split(":").map(Number), start = hour * 60 + minute;
  if (cycles > 1 && (!Number.isInteger(interval) || interval < 1 || interval > 1439 || duration > interval || start + (cycles - 1) * interval >= 1440)) return null;
  return Array.from({ length: cycles }, (_, index) => { const time = start + index * (cycles > 1 ? interval : 0); return `${String(Math.floor(time / 60)).padStart(2, "0")}:${String(time % 60).padStart(2, "0")}`; });
}
