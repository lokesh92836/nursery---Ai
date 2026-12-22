import test from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";

const source = await readFile(new URL("../src/lib/permissions.js", import.meta.url), "utf8");
const { ROLE_DEFAULT_HOME, getNavForRole } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

test("nursery owners are directed to the existing nursery dashboard", async () => {
  assert.equal(ROLE_DEFAULT_HOME.nursery, "/nursery");
  await access(new URL("../src/app/(dashboard)/nursery/page.jsx", import.meta.url));
});

test("farmers keep their own dashboard", () => {
  assert.equal(ROLE_DEFAULT_HOME.farmer, "/farmer");
});

test("farmers and nursery owners have a separate plant requests page", () => {
  assert.ok(getNavForRole("farmer").some(item => item.href === "/plant-requests"));
  assert.ok(getNavForRole("nursery").some(item => item.href === "/plant-requests"));
});
