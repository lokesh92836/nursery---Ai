import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const source = await readFile(new URL("../src/features/orders/order-document.js", import.meta.url), "utf8");
const { orderDocument } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
test("order summary escapes customer data and states the payment limitation", () => {
  const html = orderDocument({ id: "abc", crop: '<script>alert(1)</script>', quantity: 2, unit: "plant", plants: 2, unit_price: 4, subtotal: 8, status: "requested" });
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("INR 8.00"));
  assert.ok(html.includes("not a tax invoice or payment receipt"));
});
