import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const source = await readFile(new URL("../src/features/nursery/report-csv.js", import.meta.url), "utf8");
const { recordsToCsv, csvCell, csvFilename } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

test("exports heterogeneous records with quoted UTF-8 fields and safe spreadsheet text", () => {
  const csv = recordsToCsv([{type: "batch", records: [{crop: 'Tomato, "red"', notes: '=1+1', count: 4}]}, {type: "space", records: [{name: "తెలుగు", sections: ["A", "B"]}]}]);
  assert.ok(csv.startsWith('\uFEFF"record_type","count","crop","name","notes","sections"\r\n'));
  assert.match(csv, /"Tomato, ""red"""/);
  assert.match(csv, /"'=1\+1"/);
  assert.ok(csv.includes("తెలుగు"));
  assert.equal(csvCell(-5), '"-5"');
  assert.equal(csvCell(' -cmd'), '"\' -cmd"');
});

test("gives each download a safe csv filename", () => {
  assert.equal(csvFilename('nursery/2026', 'report'), 'nursery-2026.csv');
  assert.equal(csvFilename('report.CSV', 'report'), 'report.CSV');
  assert.equal(csvFilename(' ', 'report'), 'report.csv');
});
