# KrishiNest AI — Demo Payment Gateway & Farmer Plant Request Guide

> **IMPORTANT:** All transactions performed while `PAYMENT_MODE=demo` are strictly simulated for testing and evaluation. **No real money is charged**, and generated PDFs carry a prominent `DEMO PAYMENT - NOT A TAX INVOICE` banner.

---

## 1. Payment Mode Configuration (`Backend/.env`)

| Environment Variable | Default (Development) | Purpose |
| :--- | :--- | :--- |
| `PAYMENT_MODE` | `demo` | Gateway selector: `demo` uses the simulated UPI/NetBanking/Card/Pay-at-nursery flow; `razorpay` uses live Razorpay Checkout & Webhook HMAC verification. |
| `DEMO_PAYMENTS_ENABLED` | `true` | Safety switch for demo payments. **Startup in `APP_ENV=production` is rejected** unless `DEMO_PAYMENTS_ENABLED=true` is set intentionally (otherwise set `PAYMENT_MODE=razorpay`). |
| `DEMO_UPI_MPIN` | `1234` | Valid **4-digit** UPI MPIN for simulated UPI QR & UPI ID authorization. |
| `DEMO_BANK_PASSWORD` | `demo123` | Demo Net Banking login password (paired with any non-empty User ID). |
| `DEMO_OTP` | `1234` | Valid **4-digit** demo OTP for Net Banking & Card authorization steps. |

The frontend checks `GET /api/v1/marketplace/payments/config` to decide whether to open the **Demo Payment Modal** or **Razorpay Checkout**.

---

## 2. Demo Credentials & Payment Methods (`PAYMENT_MODE=demo`)

On `/marketplace`, clicking **Request this plant** opens the Plant Request modal where farmers choose **`Pay at nursery`** or **`Pay online`**. Each submitted request receives a unique **`ReqId`** (`KN-REQ-YYYYMMDD-XXXXXX`).

### A. Pay at Nursery
- **`payment_option = "pay_at_nursery"`** (`payment_method = "pay_at_nursery"`, `payment_status = "pay_at_nursery"`).
- Creates the request immediately and displays the confirmation screen with the **`ReqId`**, **Download Receipt**, and **View My Requests** buttons.
- When handing over plants (`status: "ready"` → `"delivered"`), the nursery clicks **"Cash collected & complete handover"** (`cash_collected: true`) to mark `payment_status = "paid"`.
- Farmers who started with an online request that is still `unpaid` or `failed` (in `requested` or `confirmed` status) can click **"Switch to pay at nursery"** (`POST /api/v1/marketplace/orders/{order_id}/payments/switch-to-nursery`).

### B. Demo UPI (QR & UPI ID)
- **UPI QR:** Displays an encoded `upi://pay` QR containing nursery name, amount, and **`ReqId`** (`tn=KN-REQ-...`). Click **"I have scanned, continue"** to reach the MPIN keypad.
- **UPI ID:** Enter any valid `name@bank` handle (e.g., `farmer@okaxis`, `lakshmi@okicici`).
- **Valid 4-digit MPIN:** **`1234`** -> Marks the request `paid` with a generated `DEMO-YYYYMMDD-XXXXXX` reference inside a transaction.
- **Lockout Simulation:** Any other 4-digit MPIN returns `"Incorrect MPIN, N attempt(s) left"`. **3 consecutive wrong attempts lock that payment attempt for 60 seconds** on the server (`HTTP 423`).

### C. Demo Net Banking (Skips MPIN -> Uses OTP)
- **Banks:** SBI, HDFC, ICICI, Axis, Canara, Union Bank, Other.
- **Step 1 (Bank Login):** Any non-empty User ID + Password **`demo123`**.
- **Step 2 (OTP):** Demo 4-digit OTP **`1234`**.

### D. Demo Card (Credit / Debit)
- **Success Card Number:** **`4111 1111 1111 1111`**
- **Simulated Decline Card Number:** **`4000 0000 0000 0002`** -> Passes Luhn validation, advances to OTP **`1234`**, and returns **`"Card declined"`**.
- **Cardholder Name:** Any non-empty name (min 2 chars).
- **Expiry (`MM/YY`):** Any current or future month/year (e.g., `12/29`).
- **CVV:** Any 3–4 digits (e.g., `123`).
- **Step 2 (OTP):** **`1234`**.
- *Security Note:* Card numbers, CVVs, MPINs, bank passwords, and OTPs are **never stored or logged**; only masked metadata (`last4`, `bank_name`, `masked_upi_id`) is persisted.

---

## 3. Refunds, Notifications & PDF Receipts

- **Refunds on Cancel / Decline:** Cancelling or declining a `paid` demo request automatically sets `payment_status = "refunded"` with `refund_reference` and `refunded_at`, writes an audit log entry, and notifies the farmer.
- **PDF Receipts (`GET /api/v1/marketplace/orders/{order_id}/receipt`):** Available to both the farmer and the nursery right after creation (including `requested` state). Displays **`ReqId`**, nursery & farmer details, seedling line items, subtotal, payment method/status/reference, and `DEMO PAYMENT - NOT A TAX INVOICE` when in demo mode.

---

## 4. Suggested Manual Farmer Request Walkthrough

1. **Nursery:** Ensure a polyhouse/shed and active non-sample batch (`plant_count > 0`) are listed via **My Listings** (`/my-listings`).
2. **Farmer (`Pay at nursery`):** Browse `/marketplace`, click **Request this plant**, enter quantity/unit/phone/fulfilment, select **Pay at nursery**, confirm -> see **`ReqId`** with Copy button, click **Download Receipt** (`receipt-KN-REQ-....pdf`), then click **View My Requests** (`/orders`).
3. **Farmer (`Pay online` + UPI `1234`):** On `/marketplace`, click **Request this plant**, select **Pay online**, confirm -> modal opens UPI QR / UPI ID / Net Banking / Card -> pay via UPI ID `farmer@okaxis` & MPIN **`1234`** -> download PDF receipt and view timeline (`Requested -> Accepted -> Packed -> Dispatched -> Ready -> Delivered`).
4. **Nursery Verification (`/orders`):** Verify `ReqId`, payment method, and payment status appear on request cards, accept/track/deliver (clicking **Cash collected & complete handover** for Pay at nursery requests).
5. **Automated Test Suite:** See [`Backend/tests/test_farmer_plant_requests_flow.py`](./Backend/tests/test_farmer_plant_requests_flow.py), [`Backend/tests/test_phase_f_e2e_emulator.py`](./Backend/tests/test_phase_f_e2e_emulator.py), and [`frontend/tests/farmer-plant-requests.test.mjs`](./frontend/tests/farmer-plant-requests.test.mjs).
