import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const source = await readFile(new URL("../src/features/farmer/land-geometry.js", import.meta.url), "utf8");
const { areaSquareMetres, estimatePlants } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
test("estimates the same field area regardless of point order", () => { const p = [{lat:16,lng:80},{lat:16,lng:80.001},{lat:16.001,lng:80.001},{lat:16.001,lng:80}]; assert.ok(areaSquareMetres(p) > 11800 && areaSquareMetres(p) < 12000); assert.ok(Math.abs(areaSquareMetres(p) - areaSquareMetres([...p].reverse())) < 0.01); assert.equal(areaSquareMetres(p.slice(0,2)), 0); });
test("spacing estimate handles invalid spacing and whole plants", () => { assert.equal(estimatePlants(100,50,50),400); assert.equal(estimatePlants(100,0,50),null); });
