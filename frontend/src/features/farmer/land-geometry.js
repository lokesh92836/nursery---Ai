const R = 6371008.8;
export function areaSquareMetres(points) {
  if (points.length < 3) return 0;
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    total += (b.lng - a.lng) * Math.PI / 180 * (2 + Math.sin(a.lat * Math.PI / 180) + Math.sin(b.lat * Math.PI / 180));
  }
  return Math.abs(total) * R * R / 2;
}
export function formatArea(area) { return `${(area / 4046.8564224).toFixed(2)} acres · ${(area / 10000).toFixed(2)} hectares`; }
export function estimatePlants(area, rowCm, plantCm) {
  if (!(area > 0 && rowCm > 0 && plantCm > 0)) return null;
  return Math.floor(area / (rowCm * plantCm / 10000));
}
