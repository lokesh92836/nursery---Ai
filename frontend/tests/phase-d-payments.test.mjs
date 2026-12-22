import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const valSource = await readFile(new URL("../src/features/orders/payment-validators.js", import.meta.url), "utf8");
const { isValidUpiId, formatCardNumber, luhnValid, isFutureExpiry, isValidCvv, isValidMpin, isValidOtp, getPaymentBadge, PAYMENT_STATUS_META } = await import(
  `data:text/javascript;base64,${Buffer.from(valSource).toString("base64")}`
);

test("payment validators check UPI IDs, Luhn cards, formatting, expiry, CVV, MPIN, and OTP", () => {
  assert.equal(isValidUpiId("farmer@okaxis"), true);
  assert.equal(isValidUpiId("bad-upi"), false);

  assert.equal(formatCardNumber("4111111111111111"), "4111 1111 1111 1111");
  assert.equal(luhnValid("4111 1111 1111 1111"), true);
  assert.equal(luhnValid("4000 0000 0000 0002"), true);
  assert.equal(luhnValid("4111 1111 1111 1112"), false);

  const refNow = new Date("2026-12-17T00:00:00Z");
  assert.equal(isFutureExpiry("12/26", refNow), true);
  assert.equal(isFutureExpiry("01/27", refNow), true);
  assert.equal(isFutureExpiry("11/26", refNow), false);
  assert.equal(isValidCvv("123"), true);
  assert.equal(isValidCvv("1234"), true);
  assert.equal(isValidCvv("12"), false);
  assert.equal(isValidMpin("1234"), true);
  assert.equal(isValidMpin("123"), false);
  assert.equal(isValidOtp("1234"), true);
  assert.equal(isValidOtp("12a4"), false);

  for (const status of ["unpaid", "pay_at_nursery", "pending_cod", "processing", "paid", "failed", "refunded"]) {
    assert.ok(PAYMENT_STATUS_META[status]?.label);
  }
  assert.equal(getPaymentBadge({ payment_status: "paid", payment_method: "pay_at_nursery" }).label, "Paid (Cash/Nursery)");
  assert.equal(getPaymentBadge({ payment_status: "paid", payment_method: "upi" }).label, "Paid online");
});

test("DemoPaymentModal and OrdersPage support demo tabs, banner, retry/receipt, and Razorpay mode guard", async () => {
  const modal = await readFile(new URL("../src/features/orders/demo-payment-modal.jsx", import.meta.url), "utf8");
  assert.ok(modal.includes("DEMO PAYMENT - no real money"));
  assert.ok(modal.includes("I have scanned, continue"));
  assert.ok(modal.includes("upi://pay"));
  assert.ok(modal.includes("Approve payment"));
  assert.ok(modal.includes("4-digit UPI MPIN"));
  assert.ok(modal.includes("Retry"));
  assert.ok(modal.includes("Choose another method"));
  assert.ok(modal.includes("Download Receipt"));
  assert.ok(modal.includes("View My Requests"));

  const ordersPage = await readFile(new URL("../src/app/(dashboard)/orders/page.jsx", import.meta.url), "utf8");
  assert.ok(ordersPage.includes('paymentMode === "demo" && payingOrder'));
  assert.ok(ordersPage.includes("DemoPaymentModal"));
  assert.ok(ordersPage.includes("getPaymentConfig"));
});
