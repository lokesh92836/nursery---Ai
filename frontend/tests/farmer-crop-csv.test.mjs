import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const parser = await readFile(new URL("../src/features/nursery/seed-lot-csv.js", import.meta.url), "utf8");
const url = `data:text/javascript;base64,${Buffer.from(parser).toString("base64")}`;
const source = (await readFile(new URL("../src/features/farmer/crop-csv.js", import.meta.url), "utf8")).replace('"@/features/nursery/seed-lot-csv"', JSON.stringify(url));
const { parseCropCsv } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
test("validates and parses crop records with quoted values", () => {
 const rows = parseCropCsv('crop,status,planting_date,quantity,notes\n"Tomato, red",Planted,2025-01-01,20,"healthy, growing"', '2026-01-01');
 assert.deepEqual(rows[0].errors, []); assert.equal(rows[0].payload.crop, 'Tomato, red'); assert.equal(rows[0].payload.quantity, 20); assert.equal(rows[0].payload.notes, 'healthy, growing');
});
test("rejects invalid dates, quantity and missing required fields", () => {
 const rows = parseCropCsv('crop,status,planting_date,quantity\nTomato,Planted,2025-02-30,1.5', '2026-01-01');
 assert.ok(rows[0].errors.length >= 2);
 assert.throws(() => parseCropCsv('crop,status\nTomato,Planted', '2026-01-01'));
});
