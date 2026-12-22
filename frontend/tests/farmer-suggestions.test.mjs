import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const resourcesSource = await readFile(new URL("../src/features/farmer/resources.js", import.meta.url), "utf8");
const resourcesUri = `data:text/javascript;base64,${Buffer.from(resourcesSource).toString("base64")}`;
const source = (await readFile(new URL("../src/features/farmer/suggestions.js", import.meta.url), "utf8"))
  .replace('from "./resources"', `from "${resourcesUri}"`);
const { getSuggestions } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
const ids = data => getSuggestions(data).map(item => item.id);
const expect = (data, expected) => expected.forEach(id => assert.ok(ids(data).includes(id), id));
test("borewell suggestions", () => expect({ lands: [{ waterSource: "borewell", soilValues: { ph: 7 } }] }, ["bhuvan", "wris", "cgwb", "pmksy"]));
test("rainfed suggestions", () => expect({ lands: [{ waterSource: "rainfed" }] }, ["bhuvan", "pmksy", "pmfby"]));
test("missing soil values", () => { expect({ lands: [{}] }, ["soil"]); assert.ok(!ids({ lands: [{ soilValues: { ph: 0 } }] }).includes("soil")); });
test("any saved land", () => expect({ lands: [{}] }, ["pmkisan", "pmfby"]));
test("Andhra Pradesh state", () => expect({ state: "Andhra Pradesh" }, ["annadata"]));
test("stressed or diseased plant", () => { for (const status of ["stressed", "diseased"]) expect({ plants: [{ status }] }, ["call", "kvk"]); });
test("heavy rain and heat alerts", () => { for (const type of ["heavy rain", "heat"]) expect({ alerts: [{ type }] }, ["pmfby", "imd"]); });
test("no saved data means no recommendations and matches have reasons", () => { assert.deepEqual(getSuggestions(), []); assert.ok(getSuggestions({lands:[{}]}).every(item => item.reasons.length)); });
