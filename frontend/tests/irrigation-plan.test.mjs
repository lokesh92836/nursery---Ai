import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const source = await readFile(new URL("../src/features/nursery/irrigation-plan.js", import.meta.url), "utf8");
const { waterEstimate, scheduleTimes, footprint, lineInside } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
test("estimates water from actual emitter rate and duration", () => {
  const line = { emitter_count: 10, emitter_flow_lph: 2, minutes_per_cycle: 15, cycles_per_day: 2, interval_minutes: 240, start_time: "08:00" };
  assert.deepEqual(waterEstimate(line), { perCycle: 5, perDay: 10 });
  assert.deepEqual(scheduleTimes(line), ["08:00", "12:00"]);
  assert.equal(scheduleTimes({ ...line, start_time: "23:00" }), null);
  assert.equal(waterEstimate({ ...line, emitter_flow_lph: "" }), null);
});
test("drawn lines stay within the marked footprint", () => {
  const polygon = footprint([{lat:17,lng:78},{lat:17,lng:78.001},{lat:17.001,lng:78.001},{lat:17.001,lng:78}]);
  assert.ok(lineInside({x:.35,y:.5}, {x:.65,y:.5}, polygon));
  assert.equal(lineInside({x:0,y:0}, {x:.5,y:.5}, polygon), false);
});
