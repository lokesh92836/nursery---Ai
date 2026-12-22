const TILE_SIZE = 256;
export function project(point, zoom) {
  const scale = TILE_SIZE * 2 ** zoom, sin = Math.sin(point.lat * Math.PI / 180);
  return { x: (point.lng + 180) / 360 * scale, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale };
}
export function unproject(x, y, zoom) {
  const scale = TILE_SIZE * 2 ** zoom;
  return { lng: x / scale * 360 - 180, lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * y / scale))) * 180 / Math.PI };
}
export function zoomAround(center, zoom, nextZoom, dx = 0, dy = 0) {
  const scale = 2 ** (nextZoom - zoom);
  return unproject((center.x + dx) * scale - dx, (center.y + dy) * scale - dy, nextZoom);
}
