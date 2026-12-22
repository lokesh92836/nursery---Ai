"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import { AlertTriangle, Building2, Check, CheckCircle2, Copy, CreditCard, FileDown, Lock, QrCode, Smartphone, X } from "lucide-react";
import { apiClient } from "@/lib/api-client";
import { DEMO_BANKS, UPI_APPS, formatCardNumber, isFutureExpiry, isValidCvv, isValidMpin, isValidOtp, isValidUpiId, luhnValid, stripCardNumber } from "@/features/orders/payment-validators";

const money = (value) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(Number(value || 0));
const inputCls = "mt-1 w-full rounded-lg border border-[#CBD5CE] bg-white px-3 py-2 text-sm text-[#17251D] outline-none focus:border-[#0A5030] focus:ring-2 focus:ring-[#0A5030]/15";

export function DemoPaymentModal({ order, onClose, onCompleted, onDownloadInvoice, onDownloadReceipt, onSwitchToNursery }) {
  const [tab, setTab] = useState("upi_qr");
  const [phase, setPhase] = useState("instrument"); // instrument | auth | success | failed
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const [copied, setCopied] = useState(false);

  // UPI state
  const [upiApp, setUpiApp] = useState("GPay");
  const [upiId, setUpiId] = useState("");
  const [qrUrl, setQrUrl] = useState("");
  const [mpin, setMpin] = useState("");

  // Net Banking state
  const [bankName, setBankName] = useState("SBI");
  const [bankUserId, setBankUserId] = useState("");
  const [bankPassword, setBankPassword] = useState("");

  // Card state
  const [cardNumber, setCardNumber] = useState("");
  const [cardHolder, setCardHolder] = useState(order?.farmer_name || "");
  const [expiry, setExpiry] = useState("");
  const [cvv, setCvv] = useState("");

  // Shared OTP
  const [otp, setOtp] = useState("");
  const [nextStep, setNextStep] = useState("mpin");

  const reqTag = order?.req_id || order?.id?.slice(0, 8) || "REQUEST";

  useEffect(() => {
    if (tab !== "upi_qr" || !order) return;
    const upiUri = `upi://pay?pa=demo@krishinest&pn=${encodeURIComponent(order.nursery_name || "KrishiNest Nursery")}&am=${Number(order.subtotal || 0).toFixed(2)}&cu=INR&tn=${encodeURIComponent(reqTag)}`;
    QRCode.toDataURL(upiUri, { width: 176, margin: 1, color: { dark: "#0A5030", light: "#FFFFFF" } })
      .then(setQrUrl)
      .catch(() => setQrUrl(""));
  }, [tab, order, reqTag]);

  function resetToMethod(nextTab = tab) {
    setTab(nextTab);
    setPhase("instrument");
    setError("");
    setAttempt(null);
    setMpin("");
    setOtp("");
    setBankPassword("");
    setCvv("");
  }

  async function copyReqId() {
    try {
      await navigator.clipboard.writeText(reqTag);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {}
  }

  async function startUpi(useQr = false) {
    if (!useQr && !isValidUpiId(upiId)) {
      setError("Enter a valid UPI ID in name@bank format (e.g. farmer@okaxis).");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const started = await apiClient.startDemoPayment(order.id, {
        request_id: crypto.randomUUID().replaceAll("-", ""),
        method: "upi",
        instrument: useQr ? { qr: true, app: "UPI QR" } : { upi_id: upiId.trim(), app: upiApp, qr: false },
      });
      setAttempt(started);
      setNextStep(started.next_step || "mpin");
      setMpin("");
      setPhase("auth");
    } catch (err) {
      setError(err?.message || "Could not start UPI payment.");
    } finally {
      setBusy(false);
    }
  }

  async function startNetBanking(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const started = await apiClient.startDemoPayment(order.id, {
        request_id: crypto.randomUUID().replaceAll("-", ""),
        method: "netbanking",
        instrument: { bank_name: bankName },
      });
      setAttempt(started);
      setNextStep(started.next_step || "bank_login");
      setBankUserId("");
      setBankPassword("");
      setOtp("");
      setPhase("auth");
    } catch (err) {
      setError(err?.message || "Could not open demo net banking.");
    } finally {
      setBusy(false);
    }
  }

  async function startCard(e) {
    e.preventDefault();
    const digits = stripCardNumber(cardNumber);
    if (!luhnValid(digits)) {
      setError("Enter a valid card number (Luhn check failed).");
      return;
    }
    if (!cardHolder.trim() || cardHolder.trim().length < 2) {
      setError("Enter cardholder name.");
      return;
    }
    if (!isFutureExpiry(expiry)) {
      setError("Enter a valid future expiry in MM/YY format.");
      return;
    }
    if (!isValidCvv(cvv)) {
      setError("Enter a valid 3 or 4 digit CVV.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const started = await apiClient.startDemoPayment(order.id, {
        request_id: crypto.randomUUID().replaceAll("-", ""),
        method: "card",
        instrument: { card_number: digits, card_holder: cardHolder.trim(), expiry: expiry.trim(), cvv: cvv.trim() },
      });
      setAttempt(started);
      setNextStep(started.next_step || "otp");
      setOtp("");
      setCvv("");
      setPhase("auth");
    } catch (err) {
      setError(err?.message || "Could not initiate card payment.");
    } finally {
      setBusy(false);
    }
  }

  async function authorizeStep(e) {
    e.preventDefault();
    if (!attempt) return;
    if (nextStep === "mpin" && !isValidMpin(mpin)) {
      setError("Enter your 4-digit UPI MPIN.");
      return;
    }
    if (nextStep === "otp" && !isValidOtp(otp)) {
      setError("Enter the 4-digit OTP.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const payload = nextStep === "mpin"
        ? { step: "mpin", value: mpin.trim() }
        : nextStep === "bank_login"
          ? { step: "bank_login", user_id: bankUserId.trim(), password: bankPassword }
          : { step: "otp", value: otp.trim() };

      const res = await apiClient.authorizeDemoPayment(order.id, attempt.attempt_id, payload);
      if (res.completed) {
        setReceipt(res);
        setPhase("success");
        await onCompleted?.(res);
      } else {
        setAttempt(res.attempt);
        setNextStep(res.next_step || "otp");
        setBankPassword("");
        setOtp("");
      }
    } catch (err) {
      const msg = err?.message || "Payment authorization failed.";
      setError(msg);
      if (err?.status === 423 || err?.code === "payment_declined" || err?.code === "payment_locked") {
        setPhase("failed");
      }
    } finally {
      setBusy(false);
    }
  }

  async function switchToNursery() {
    setBusy(true);
    setError("");
    try {
      const res = onSwitchToNursery
        ? await onSwitchToNursery(order)
        : await apiClient.switchToPayAtNursery(order.id);
      setReceipt({
        ...res,
        amount_paid: order.subtotal,
        payment_method: "pay_at_nursery",
        payment_status: "pay_at_nursery",
        payment_reference: "Pay at nursery",
        paid_at: new Date().toISOString(),
        switched_to_nursery: true,
      });
      setPhase("success");
      await onCompleted?.(res);
    } catch (err) {
      setError(err?.message || "Could not switch to Pay at nursery.");
    } finally {
      setBusy(false);
    }
  }

  if (!order) return null;
  const triggerReceipt = onDownloadReceipt || onDownloadInvoice;

  return (
    <div role="dialog" aria-modal="true" aria-label="Demo payment checkout" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4">
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#DCE8DF] bg-white shadow-2xl">
        <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-5 py-2.5 text-xs font-semibold text-amber-900">
          <AlertTriangle size={14} className="shrink-0 text-amber-700" />
          DEMO PAYMENT - no real money will be charged. Use demo credentials to complete your request.
        </div>

        <div className="flex items-start justify-between gap-3 border-b px-5 py-4">
          <div>
            <p className="font-mono text-xs font-semibold text-[#0A5030]">{reqTag} · <span className="font-sans font-normal text-[#64748B]">{order.nursery_name || "KrishiNest Nursery"}</span></p>
            <h2 className="mt-0.5 text-lg font-bold text-[#17251D]">Pay {money(order.subtotal)}</h2>
            <p className="text-xs text-[#64748B]">{order.crop} ({order.quantity} {order.unit === "tray" ? "trays" : "plants"} · {order.plants} plants)</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close payment modal" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100">
            <X size={18} />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-800">{error}</div>}

          {phase === "instrument" && (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="tablist">
                {[
                  ["upi_qr", "UPI QR", QrCode],
                  ["upi_id", "UPI ID", Smartphone],
                  ["netbanking", "Net Banking", Building2],
                  ["card", "Card", CreditCard],
                ].map(([key, label, Icon]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={tab === key}
                    onClick={() => { setTab(key); setError(""); }}
                    className={`flex items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-semibold transition ${tab === key ? "border-[#0A5030] bg-[#edf7ed] text-[#0A5030]" : "border-[#DCE8DF] bg-white text-slate-600 hover:bg-slate-50"}`}
                  >
                    <Icon size={14} /> {label}
                  </button>
                ))}
              </div>

              {tab === "upi_qr" && (
                <div className="flex flex-col items-center space-y-3 rounded-xl border bg-[#f7faf6] p-4 text-center">
                  {qrUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={qrUrl} alt="Demo UPI QR code" className="h-44 w-44 rounded-lg border bg-white p-1.5" />
                  ) : (
                    <p className="text-xs text-slate-500">Generating demo QR...</p>
                  )}
                  <div className="space-y-0.5 text-xs text-slate-600">
                    <p className="font-semibold text-[#17251D]">{order.nursery_name || "KrishiNest Nursery"} · {money(order.subtotal)}</p>
                    <p className="font-mono text-[11px] text-[#0A5030]">{reqTag}</p>
                    <p>This QR is for display only. Click continue to enter demo MPIN <strong className="font-mono">1234</strong>.</p>
                  </div>
                  <button type="button" disabled={busy} onClick={() => void startUpi(true)} className="w-full rounded-xl bg-[#0A5030] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                    {busy ? "Preparing MPIN..." : "I have scanned, continue"}
                  </button>
                </div>
              )}

              {tab === "upi_id" && (
                <div className="space-y-3">
                  <div className="grid grid-cols-4 gap-2">
                    {UPI_APPS.map((app) => (
                      <button
                        key={app}
                        type="button"
                        onClick={() => setUpiApp(app)}
                        className={`rounded-lg border py-2 text-xs font-semibold ${upiApp === app ? "border-[#0A5030] bg-[#edf7ed] text-[#0A5030]" : "border-slate-200 bg-white text-slate-600"}`}
                      >
                        {app}
                      </button>
                    ))}
                  </div>
                  <label className="block text-xs font-semibold text-[#36503e]">
                    UPI ID ({upiApp})
                    <input
                      className={inputCls}
                      placeholder="farmer@okaxis"
                      value={upiId}
                      onChange={(e) => setUpiId(e.target.value)}
                    />
                  </label>
                  <button type="button" disabled={busy} onClick={() => void startUpi(false)} className="w-full rounded-xl bg-[#0A5030] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                    {busy ? "Preparing UPI..." : `Continue to MPIN (${money(order.subtotal)})`}
                  </button>
                </div>
              )}

              {tab === "netbanking" && (
                <form onSubmit={startNetBanking} className="space-y-3">
                  <label className="block text-xs font-semibold text-[#36503e]">
                    Choose bank
                    <select className={inputCls} value={bankName} onChange={(e) => setBankName(e.target.value)}>
                      {DEMO_BANKS.map((bank) => <option key={bank} value={bank}>{bank}</option>)}
                    </select>
                  </label>
                  <p className="rounded-lg bg-[#f2f8f3] p-2.5 text-xs text-[#4d6853]">
                    Demo bank login follows (no MPIN needed): any User ID, password <strong className="font-mono">demo123</strong>, OTP <strong className="font-mono">1234</strong>.
                  </p>
                  <button type="submit" disabled={busy} className="w-full rounded-xl bg-[#0A5030] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                    {busy ? "Connecting..." : `Proceed to ${bankName}`}
                  </button>
                </form>
              )}

              {tab === "card" && (
                <form onSubmit={startCard} className="space-y-3">
                  <label className="block text-xs font-semibold text-[#36503e]">
                    Card number
                    <input
                      className={inputCls}
                      placeholder="4111 1111 1111 1111"
                      value={cardNumber}
                      onChange={(e) => setCardNumber(formatCardNumber(e.target.value))}
                      required
                    />
                  </label>
                  <div className="flex flex-wrap gap-2 text-[11px]">
                    <button type="button" onClick={() => { setCardNumber("4111 1111 1111 1111"); setExpiry("12/29"); setCvv("123"); }} className="rounded border px-2 py-1 text-[#0A5030]">Fill demo success card</button>
                    <button type="button" onClick={() => { setCardNumber("4000 0000 0000 0002"); setExpiry("12/29"); setCvv("123"); }} className="rounded border px-2 py-1 text-red-700">Fill demo decline card</button>
                  </div>
                  <label className="block text-xs font-semibold text-[#36503e]">
                    Cardholder name
                    <input className={inputCls} value={cardHolder} onChange={(e) => setCardHolder(e.target.value)} required />
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block text-xs font-semibold text-[#36503e]">
                      Expiry (MM/YY)
                      <input className={inputCls} placeholder="12/29" maxLength={5} value={expiry} onChange={(e) => setExpiry(e.target.value)} required />
                    </label>
                    <label className="block text-xs font-semibold text-[#36503e]">
                      CVV
                      <input className={inputCls} type="password" inputMode="numeric" maxLength={4} placeholder="***" value={cvv} onChange={(e) => setCvv(e.target.value)} required />
                    </label>
                  </div>
                  <button type="submit" disabled={busy} className="w-full rounded-xl bg-[#0A5030] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                    {busy ? "Validating..." : `Continue to OTP (${money(order.subtotal)})`}
                  </button>
                </form>
              )}

              {["requested", "confirmed"].includes(order.status) && order.payment_status !== "pay_at_nursery" && (
                <div className="border-t pt-3 text-center">
                  <button type="button" disabled={busy} onClick={() => void switchToNursery()} className="text-xs font-semibold text-[#0A5030] underline hover:text-[#063820] disabled:opacity-50">
                    Prefer to pay later? Switch to Pay at nursery
                  </button>
                </div>
              )}
            </>
          )}

          {phase === "auth" && (
            <form onSubmit={authorizeStep} className="space-y-4">
              <div className="space-y-1 rounded-xl border border-[#dce8df] bg-[#f7fbf7] p-3 text-xs">
                <p className="flex items-center gap-1.5 font-semibold text-[#0A5030]"><Lock size={13} /> Approve payment</p>
                <p>Payee: <strong>{order.nursery_name || "Registered Nursery"}</strong></p>
                <p>Amount: <strong>{money(order.subtotal)}</strong> · ReqId <strong className="font-mono">{reqTag}</strong></p>
                <p className="text-[#64748B]">Instrument: {attempt?.masked_instrument}</p>
              </div>

              {nextStep === "mpin" && (
                <div className="space-y-3">
                  <label className="block text-xs font-semibold text-[#36503e]">
                    Enter 4-digit UPI MPIN <span className="font-normal text-[#64748B]">(Demo MPIN: 1234)</span>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      className={`${inputCls} text-center font-mono text-lg tracking-[0.5em]`}
                      value={mpin}
                      onChange={(e) => setMpin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                      required
                    />
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {["1", "2", "3", "4", "5", "6", "7", "8", "9", "Clear", "0", "⌫"].map((key) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          if (key === "Clear") setMpin("");
                          else if (key === "⌫") setMpin((v) => v.slice(0, -1));
                          else if (mpin.length < 4) setMpin((v) => v + key);
                        }}
                        className="rounded-lg border border-slate-200 bg-slate-50 py-2.5 text-sm font-semibold hover:bg-slate-100"
                      >
                        {key}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {nextStep === "bank_login" && (
                <div className="space-y-3">
                  <label className="block text-xs font-semibold text-[#36503e]">
                    Bank User ID
                    <input className={inputCls} value={bankUserId} onChange={(e) => setBankUserId(e.target.value)} placeholder="Any user ID" required />
                  </label>
                  <label className="block text-xs font-semibold text-[#36503e]">
                    Demo Password <span className="font-normal text-[#64748B]">(Use demo123)</span>
                    <input type="password" className={inputCls} value={bankPassword} onChange={(e) => setBankPassword(e.target.value)} required />
                  </label>
                </div>
              )}

              {nextStep === "otp" && (
                <label className="block text-xs font-semibold text-[#36503e]">
                  Enter 4-digit Demo OTP <span className="font-normal text-[#64748B]">(Use 1234)</span>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    className={`${inputCls} text-center font-mono text-lg tracking-[0.5em]`}
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 4))}
                    required
                  />
                </label>
              )}

              <div className="flex gap-2">
                <button type="submit" disabled={busy} className="flex-1 rounded-xl bg-[#0A5030] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                  {busy ? "Verifying..." : "Submit"}
                </button>
                <button type="button" disabled={busy} onClick={() => resetToMethod(tab)} className="rounded-xl border px-3 py-2.5 text-xs font-semibold text-slate-600">
                  Back
                </button>
              </div>
            </form>
          )}

          {phase === "failed" && (
            <div className="space-y-4 rounded-xl border border-red-200 bg-red-50/50 p-4 text-center">
              <p className="text-sm font-bold text-red-800">Payment unsuccessful</p>
              <p className="text-xs text-red-700">{error || "Transaction declined or locked after 3 failed attempts."}</p>
              <div className="flex flex-wrap justify-center gap-2">
                <button type="button" onClick={() => resetToMethod(tab)} className="rounded-xl bg-[#0A5030] px-4 py-2 text-xs font-semibold text-white">Retry</button>
                <button type="button" onClick={() => resetToMethod(tab === "upi_qr" ? "upi_id" : "upi_qr")} className="rounded-xl border bg-white px-4 py-2 text-xs font-semibold text-[#17251D]">Choose another method</button>
              </div>
            </div>
          )}

          {phase === "success" && (
            <div className="space-y-4 rounded-xl border border-[#b9dcc2] bg-[#f2f8f3] p-5 text-center">
              <CheckCircle2 className="mx-auto h-11 w-11 text-[#0A5030]" />
              <div>
                <h3 className="text-base font-bold text-[#0A5030]">
                  {receipt?.switched_to_nursery ? "Switched to Pay at nursery" : "Request placed & Demo Payment Successful"}
                </h3>
                <p className="mt-1 text-xs text-[#4d6853]">{order.crop} ({order.quantity} {order.unit === "tray" ? "trays" : "plants"}) · {money(receipt?.amount_paid ?? order.subtotal)}</p>
              </div>
              <div className="space-y-1.5 rounded-lg border bg-white p-3 text-left text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span><strong>ReqId:</strong> <span className="font-mono font-semibold text-[#0A5030]">{reqTag}</span></span>
                  <button type="button" onClick={() => void copyReqId()} className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium text-[#0A5030]">
                    {copied ? <><Check size={11} /> Copied</> : <><Copy size={11} /> Copy</>}
                  </button>
                </div>
                <p><strong>Nursery:</strong> {order.nursery_name || "Registered Nursery"}</p>
                <p><strong>Payment Method &amp; Status:</strong> {(receipt?.payment_method || tab).toUpperCase()} · {receipt?.switched_to_nursery ? "Pay at nursery" : "Paid online"}</p>
                <p><strong>Transaction Reference:</strong> <span className="font-mono">{receipt?.payment_reference || receipt?.attempt?.transaction_id || "Pay at nursery"}</span></p>
                <p><strong>Time:</strong> {new Date(receipt?.paid_at || Date.now()).toLocaleString("en-IN")}</p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                {triggerReceipt && (
                  <button type="button" onClick={() => void triggerReceipt(order)} className="inline-flex items-center gap-1.5 rounded-xl bg-[#0A5030] px-4 py-2 text-xs font-semibold text-white">
                    <FileDown size={14} /> Download Receipt
                  </button>
                )}
                <Link href="/orders" onClick={onClose} className="inline-flex items-center rounded-xl border bg-white px-4 py-2 text-xs font-semibold text-[#17251D]">
                  View My Requests
                </Link>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
