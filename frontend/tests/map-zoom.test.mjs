import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const source = await readFile(new URL("../src/features/nursery/map-zoom.js", import.meta.url), "utf8");
const { project, unproject, zoomAround } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

test("zooming around a pointer keeps the same geographic point underneath it", () => {
  const center = project({ lat: 17.385, lng: 78.4867 }, 17), dx = 115, dy = -73;
  const before = unproject(center.x + dx, center.y + dy, 17);
  for (const nextZoom of [16, 18, 20]) {
    const newCenter = project(zoomAround(center, 17, nextZoom, dx, dy), nextZoom);
    const after = unproject(newCenter.x + dx, newCenter.y + dy, nextZoom);
    assert.ok(Math.abs(before.lat - after.lat) < 1e-9);
    assert.ok(Math.abs(before.lng - after.lng) < 1e-9);
  }
});
