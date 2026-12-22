import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const csvSource = await readFile(new URL("../src/features/nursery/seed-lot-csv.js", import.meta.url), "utf8");
const csvUrl = `data:text/javascript;base64,${Buffer.from(csvSource).toString("base64")}`;
const source = (await readFile(new URL("../src/features/nursery/seedling-csv.js", import.meta.url), "utf8")).replace("@/features/nursery/seed-lot-csv", csvUrl);
const { parseSeedlingCsv, parseCombinedSeedlingCsv } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
const spaces = [{ id: "s1", name: "North House", sections: ["Tray 1"], is_sample: false }, { id: "s2", name: "Demo", sections: ["Tray 1"], is_sample: true }];

test("parses quoted space names and sections and rejects duplicates", () => {
  const result = parseSeedlingCsv('name,capacity,sections,structure_type\n"East, House",200,Tray 1|Tray 2,polyhouse', "spaces", spaces);
  assert.equal(result.records[0].payload.name, "East, House");
  assert.deepEqual(result.records[0].payload.sections, ["Tray 1", "Tray 2"]);
  assert.equal(parseSeedlingCsv("name,capacity,sections\nNorth House,200,Tray 1", "spaces", spaces).errors.length, 1);
});

test("one file groups spaces and batches and validates their combined capacity", () => {
  const header = "space,structure_type,capacity,section,crop,variety,sowing_date,seed_quantity,germinated_count,plant_count\n";
  const rows = "South,polyhouse,200,Tray 1,Tomato,Local,2026-01-15,100,80,75\nSouth,polyhouse,200,Tray 2,Chilli,Local,2026-01-16,100,80,70\n";
  const result = parseCombinedSeedlingCsv(header + rows, spaces);
  assert.deepEqual(result.errors, []);
  assert.equal(result.newSpaces.length, 1);
  assert.deepEqual(result.newSpaces[0].payload.sections, ["Tray 1", "Tray 2"]);
  assert.equal(result.batchRows.length, 2);
  assert.match(parseCombinedSeedlingCsv(header + rows.replaceAll(",200,", ",100,"), spaces).errors.join(" "), /capacity/);
  assert.match(parseCombinedSeedlingCsv(header + rows.replace("South,polyhouse,200,Tray 2", "South,shed,200,Tray 2"), spaces).errors.join(" "), /inconsistent/);
});

test("combined CSV reuses existing spaces and rejects unknown sections and samples", () => {
  const header = "space,section,crop,variety,sowing_date,seed_quantity\n";
  const valid = parseCombinedSeedlingCsv(header + "North House,Tray 1,Tomato,Local,2026-01-15,100", spaces.map(s => ({ capacity: 1000, occupied: 0, ...s })));
  assert.deepEqual(valid.errors, []);
  assert.equal(valid.newSpaces.length, 0);
  assert.equal(valid.batchRows.length, 1);
  assert.ok(parseCombinedSeedlingCsv(header + "North House,Tray 2,Tomato,Local,2026-01-15,100", spaces).errors.length);
  assert.ok(parseCombinedSeedlingCsv(header + "Demo,Tray 1,Tomato,Local,2026-01-15,100", spaces).errors.length);
});

test("validates space, section, dates and plant counts before import", () => {
  const header = "space,section,crop,variety,sowing_date,seed_quantity,germinated_count,plant_count\n";
  const good = parseSeedlingCsv(header + "North House,Tray 1,Tomato,Local,2026-01-15,100,80,75", "batches", spaces);
  assert.equal(good.records[0].payload.shed_id, "s1");
  assert.equal(good.records[0].payload.is_sample, false);
  for (const row of ["Demo,Tray 1,Tomato,Local,2026-01-15,100,80,75", "North House,Missing,Tomato,Local,2026-01-15,100,80,75", "North House,Tray 1,Tomato,Local,2026-02-30,100,80,75", "North House,Tray 1,Tomato,Local,2026-01-15,100,80,90"]) {
    assert.ok(parseSeedlingCsv(header + row, "batches", spaces).errors.length > 0);
  }
});


test("imports tray counts and validates tray capacity", () => {
  const header = "space,section,crop,variety,sowing_date,seed_quantity,germinated_count,plant_count,tray_count,plants_per_tray\n";
  const base = "North House,Tray 1,Tomato,Local,2026-01-15,100,80,75,";
  const valid = parseCombinedSeedlingCsv(header + base + "2,50", spaces.map(s => ({ capacity: 1000, occupied: 0, ...s })));
  assert.deepEqual(valid.errors, []);
  assert.equal(valid.batchRows[0].payload.tray_count, 2);
  assert.equal(valid.batchRows[0].payload.plants_per_tray, 50);
  assert.match(parseSeedlingCsv(header + base + "2,", "batches", spaces).errors.join(" "), /both/);
  assert.match(parseSeedlingCsv(header + base + "1,50", "batches", spaces).errors.join(" "), /capacity/);
});


test("downloaded template imports all documented batch fields", async () => {
  const component = await readFile(new URL("../src/features/nursery/seedling-csv-import.jsx", import.meta.url), "utf8");
  const template = JSON.parse(component.match(/const template = (".*");/)[1]);
  const result = parseCombinedSeedlingCsv(template, []);
  assert.deepEqual(result.errors, []);
  assert.equal(result.batchRows.length, 5);
  assert.deepEqual(result.batchRows.map(row => row.payload.batch_name), ["Tomato January", "Chilli January", "Okra January", "Brinjal January", "Pepper January"]);
  assert.equal(result.batchRows[0].payload.status, "active");
  assert.equal(result.batchRows[0].payload.tray_count, 2);
  assert.equal(result.batchRows[0].payload.expected_ready_date, "2026-02-15");
});

test("combined CSV supports seed_lot_id, shade net variants, case-insensitive sections, and blank rows", () => {
  const header = "space,structure_type,capacity,section,crop,variety,sowing_date,seed_quantity,germinated_count,plant_count,seed_lot_id\n";
  const rows = [
    "Shade One,Shade Net,300,Bed 1,Banana,A grade,2026-12-01,100,90,85,lot_123",
    "north house,,1000,tray 1,Tomato,Local,2026-12-02,100,80,75,",
    ",,,,,,,,,,",
  ].join("\n");
  const existing = [{ id: "s1", name: "North House", capacity: 1000, occupied: 0, sections: ["Tray 1"], structure_type: "polyhouse", is_sample: false }];
  const parsed = parseCombinedSeedlingCsv(header + rows, existing);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.newSpaces.length, 1);
  assert.equal(parsed.newSpaces[0].payload.structure_type, "shade_net");
  assert.equal(parsed.batchRows.length, 2);
  assert.equal(parsed.batchRows[0].payload.seed_lot_id, "lot_123");
  assert.equal(parsed.batchRows[1].payload.section, "Tray 1");
  const badLot = parseCombinedSeedlingCsv(header + "North House,,1000,Tray 1,Tomato,Local,2026-12-02,100,80,75,bad lot!", existing);
  assert.ok(badLot.errors.length > 0);
});
