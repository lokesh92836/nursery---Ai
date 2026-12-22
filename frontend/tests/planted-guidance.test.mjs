import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const source = await readFile(new URL("../src/features/farmer/planted-guidance.js", import.meta.url), "utf8");
const { plantedGuidance } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
test("guidance uses planted crops only for the selected land and plot", () => {
  const records = [
    { id:"a",land_id:"one",plot_id:"north",status:"Planted" },
    { id:"b",land_id:"one",plot_id:"south",status:"Planned" },
    { id:"c",land_id:"one",plot_id:"south",status:"Planted" },
    { id:"d",land_id:"two",plot_id:"north",status:"Planted" },
    { id:"e",land_id:"one",plot_id:"north",status:"Harvested" },
  ];
  assert.deepEqual(plantedGuidance(records,"one").map(item => item.id),["a","c"]);
  assert.deepEqual(plantedGuidance(records,"one","north").map(item => item.id),["a"]);
  assert.deepEqual(plantedGuidance(records,"missing"),[]);
});
