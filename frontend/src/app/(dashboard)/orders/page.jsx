"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, ClipboardList, Clock3, CreditCard, FileDown, Package, Star, Truck } from "lucide-react";
import { OrdersPanel } from "@/features/nursery/orders-panel";
import { EnquiryThread } from "@/components/shared/enquiry-thread";
import { DemoPaymentModal } from "@/features/orders/demo-payment-modal";
import { getPaymentBadge } from "@/features/orders/payment-validators";
import { useAuth } from "@/features/auth/auth-context";
import { useNotifications } from "@/features/notifications/notification-context";
import { useLowBandwidth } from "@/features/settings/low-bandwidth";
import { apiClient } from "@/lib/api-client";
import { QUERY_KEYS, invalidateDomainQueries } from "@/lib/domain-queries";
import { PageHeader } from "@/components/shared/page-header";
import { recordsToCsv, downloadCsv } from "@/features/nursery/report-csv";
import { downloadOrderDocument } from "@/features/orders/order-document";

const money = value => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(value || 0);
const labels = { requested: "Requested", confirmed: "Confirmed", ready: "Ready for handover", delivered: "Handed over", cancelled: "Cancelled", rejected: "Declined" };
const actions = { requested: [["confirmed", "Confirm"], ["rejected", "Decline"]], confirmed: [["ready", "Mark ready"], ["cancelled", "Cancel"]], ready: [["delivered", "Complete handover"], ["cancelled", "Cancel"]] };
const trackingSteps = [
  ["requested", "Requested"],
  ["confirmed", "Confirmed"],
  ["packed", "Packed"],
  ["dispatched", "Dispatched"],
  ["ready", "Ready"],
  ["delivered", "Delivered"],
];

function loadRazorpayCheckoutScript() {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

function ReviewForm({ order, onSubmitted, onClose }) {
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      await apiClient.createOrderReview(order.id, { rating: Number(rating), comment: comment.trim() });
      onSubmitted(order.id, rating);
    } catch (err) {
      setError(err?.message || "Could not submit review.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="review-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <form onSubmit={submit} className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-6">
        <p className="text-xs font-semibold uppercase tracking-wide text-[#39744a]">Delivered request</p>
        <h2 id="review-title" className="mt-1 text-xl font-semibold text-[#173d28]">Rate your experience</h2>
        <div className="mt-4 rounded-xl bg-[#f2f8f3] p-3 text-sm text-[#315841]">
          <p className="font-semibold">{order.crop} {order.variety ? `· ${order.variety}` : ""}</p>
          <p className="mt-1 text-xs">{order.nursery_name || "Nursery"} · {order.req_id || order.id.slice(0, 8)}</p>
        </div>
        <fieldset className="mt-5">
          <legend className="text-sm font-semibold text-[#193f29]">Your rating <span className="text-red-600">*</span></legend>
          <div className="mt-2 flex gap-1">{[1, 2, 3, 4, 5].map(n => <label key={n} className="cursor-pointer rounded-lg p-1.5 text-amber-500 focus-within:ring-2 focus-within:ring-green-700">
            <input className="sr-only" type="radio" name="rating" value={n} checked={rating === n} onChange={() => setRating(n)} required aria-label={`${n} ${n === 1 ? "star" : "stars"}`}/>
            <Star size={29} fill={n <= rating ? "currentColor" : "none"} aria-hidden="true"/>
          </label>)}</div>
          <p className="mt-1 text-xs text-slate-500">{rating ? `${rating} out of 5 stars` : "Select a rating"}</p>
        </fieldset>
        <label className="mt-5 block text-sm font-semibold text-[#193f29]">Your review <span className="font-normal text-slate-500">(optional)</span>
          <textarea value={comment} onChange={e => setComment(e.target.value)} maxLength={1000} rows={4} placeholder="Tell us about your plants and your experience with the nursery" className="mt-2 w-full rounded-xl border border-[#d5e5d8] px-3 py-2.5 text-sm font-normal outline-none focus:border-[#145c36] focus:ring-2 focus:ring-[#145c36]/15"/>
        </label>
        {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} disabled={busy} className="rounded-lg border px-4 py-2.5 text-sm font-semibold text-slate-600">Cancel</button>
          <button disabled={busy || !rating} className="rounded-lg bg-[#0A5030] px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Submitting..." : "Submit rating & review"}</button>
        </div>
      </form>
    </div>
  );
}

function MarketplaceOrders({ owner, onStockChange }) {
  const queryClient = useQueryClient();
  const { refresh: refreshNotifications } = useNotifications();
  const { lowBandwidth } = useLowBandwidth();
  const [orders, setOrders] = useState([]), [loading, setLoading] = useState(true), [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState("");
  const [reviewedOrders, setReviewedOrders] = useState({});
  const [reviewOrder, setReviewOrder] = useState(null);
  const [rejectDraft, setRejectDraft] = useState(null);
  const [payingOrder, setPayingOrder] = useState(null);
  const [paymentSelections, setPaymentSelections] = useState({});
  const [openAttempts, setOpenAttempts] = useState({});
  const [attemptsByOrder, setAttemptsByOrder] = useState({});
  const requestVersion = useRef(0);
  const [search, setSearch] = useState(""), [status, setStatus] = useState("all");

  const paymentConfigQuery = useQuery({
    queryKey: QUERY_KEYS.paymentConfig,
    queryFn: () => apiClient.getPaymentConfig().catch(() => ({ payment_mode: "demo", demo_payments_enabled: true })),
  });
  const paymentMode = paymentConfigQuery.data?.payment_mode || "demo";

  const load = useCallback(async (silent = false) => {
    const version = ++requestVersion.current;
    if (!silent) setLoading(true);
    try {
      const result = await apiClient.listMarketplaceOrders();
      if (version === requestVersion.current) { setOrders(result); setError(""); }
    } catch (err) {
      if (version === requestVersion.current) setError(err.message);
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); return () => { requestVersion.current += 1; }; }, [load]);

  useEffect(() => {
    if (busy) return;
    const refresh = () => { if (!document.hidden) void load(true); };
    const timer = window.setInterval(refresh, lowBandwidth ? 180000 : 30000);
    document.addEventListener("visibilitychange", refresh);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [busy, load, lowBandwidth]);

  const visible = useMemo(() => orders.filter(o => (status === "all" || o.status === status) && `${o.req_id || ""} ${o.crop} ${o.variety} ${o.id} ${o.farmer_name} ${o.nursery_name || ""}`.toLowerCase().includes(search.trim().toLowerCase())), [orders, search, status]);

  function exportOrders() {
    const records = visible.map(({ id, req_id, created_at, updated_at, status, payment_status, payment_method, payment_reference, amount_paid, paid_at, fulfilment_stage, crop, variety, quantity, unit, plants, unit_price, subtotal, farmer_name, phone, nursery_name, nursery_contact, fulfilment, address, notes }) => ({ id, req_id: req_id || "", created_at, updated_at, status, payment_method: payment_method || "", payment_status: payment_status || "unpaid", payment_reference, amount_paid, paid_at, fulfilment_stage: fulfilment_stage || status, crop, variety, quantity, unit, plants, unit_price, subtotal, farmer_name, phone, nursery_name, nursery_contact, fulfilment, address, notes }));
    downloadCsv(recordsToCsv([{ type: "marketplace_order", records }]), owner ? "marketplace-orders.csv" : "my-plant-requests.csv");
  }

  async function update(order, next, reason = "", collected = false) {
    if (next === "rejected" && !reason && rejectDraft?.id !== order.id) {
      setRejectDraft({ id: order.id, reason: "" });
      return;
    }
    if (next === "delivered" && !window.confirm(collected ? "Confirm handover and mark payment collected in cash?" : "Confirm handover? This deducts the requested plants from the batch.")) return;
    if (next === "cancelled" && !window.confirm(owner ? "Cancel this order request?" : "Cancel this plant request?")) return;
    requestVersion.current += 1; setLoading(false); setBusy(order.id); setError(""); setNotice("");
    try {
      const updated = await apiClient.updateMarketplaceOrder(order.id, next, reason, collected ? { cod_collected: true, cash_collected: true } : {});
      setOrders(current => current.map(item => item.id === order.id ? updated : item));
      setRejectDraft(null);
      setNotice(`${owner ? "Order" : "Request"} ${labels[next].toLowerCase()}.`);
      await invalidateDomainQueries(queryClient, [QUERY_KEYS.marketplaceOrders, QUERY_KEYS.marketplaceListings, QUERY_KEYS.myListings, QUERY_KEYS.nurseryBatches]);
      void refreshNotifications();
      if (next === "delivered") await onStockChange?.();
    } catch (err) { setError(err.message); } finally { setBusy(""); }
  }

  async function switchToNursery(order) {
    setBusy(order.id); setError(""); setNotice("");
    try {
      await apiClient.switchToPayAtNursery(order.id);
      setNotice(`Switched ${order.req_id || order.id.slice(0, 8)} to Pay at nursery.`);
      await invalidateDomainQueries(queryClient, [QUERY_KEYS.marketplaceOrders]);
      await load(true);
    } catch (err) {
      setError(err?.message || "Could not switch to Pay at nursery.");
    } finally {
      setBusy("");
    }
  }

  async function updateTracking(order, stage) {
    setBusy(order.id); setError(""); setNotice("");
    try {
      const updated = await apiClient.updateMarketplaceOrderTracking(order.id, stage);
      setOrders(current => current.map(item => item.id === order.id ? updated : item));
      setNotice(`Tracking updated to ${stage}.`);
      await invalidateDomainQueries(queryClient, [QUERY_KEYS.marketplaceOrders]);
    } catch (err) {
      setError(err?.message || "Tracking update failed.");
    } finally { setBusy(""); }
  }

  async function payOnline(order) {
    if (paymentConfigQuery.isLoading) {
      setNotice("Checking payment gateway mode...");
      return;
    }
    if (paymentMode === "demo") {
      setError("");
      setNotice("");
      setPayingOrder(order);
      return;
    }
    setBusy(order.id); setError(""); setNotice("");
    try {
      const paymentOrder = await apiClient.createPaymentOrder(order.id);
      if (paymentOrder.payment_status === "paid") {
        await load(true);
        setNotice("Order is already marked paid.");
        setBusy("");
        return;
      }
      const scriptLoaded = await loadRazorpayCheckoutScript();
      if (!scriptLoaded || !window.Razorpay) {
        setError("Could not load Razorpay checkout script in browser.");
        setBusy("");
        return;
      }
      const rzp = new window.Razorpay({
        key: paymentOrder.key_id || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID,
        amount: paymentOrder.amount,
        currency: paymentOrder.currency,
        order_id: paymentOrder.razorpay_order_id,
        name: order.nursery_name || "KrishiNest AI Nursery",
        description: `${order.crop} (${order.plants} plants)`,
        prefill: { name: order.farmer_name, contact: order.phone },
        modal: {
          ondismiss: () => setBusy(""),
        },
        handler: async (response) => {
          try {
            await apiClient.verifyPaymentCheckout(order.id, {
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
            });
            setNotice("Payment confirmed!");
            await invalidateDomainQueries(queryClient, [QUERY_KEYS.marketplaceOrders]);
            await load(true);
          } catch (verifyErr) {
            setError(verifyErr?.message || "Payment signature check failed.");
          } finally {
            setBusy("");
          }
        },
      });
      rzp.open();
    } catch (err) {
      if (err?.code === "razorpay_disabled") {
        queryClient.setQueryData(QUERY_KEYS.paymentConfig, (cur) => ({ ...(cur || {}), payment_mode: "demo", demo_payments_enabled: true }));
        setPayingOrder(order);
      } else {
        setError(err?.message || "Could not start online payment.");
      }
      setBusy("");
    }
  }

  async function togglePaymentHistory(orderId) {
    const nextOpen = !openAttempts[orderId];
    setOpenAttempts((cur) => ({ ...cur, [orderId]: nextOpen }));
    if (nextOpen && !attemptsByOrder[orderId]) {
      try {
        const res = await apiClient.listOrderPayments(orderId);
        setAttemptsByOrder((cur) => ({ ...cur, [orderId]: res.attempts || [] }));
      } catch (err) {
        setError(err?.message || "Could not load payment attempts.");
      }
    }
  }

  const markThreadRead = useCallback((tid) => {
    setOrders(cur => cur.map(item => item.id === tid ? { ...item, ...(owner ? { nursery_unread: 0 } : { farmer_unread: 0 }) } : item));
  }, [owner]);

  async function downloadInvoicePdf(order) {
    setError("");
    const orderId = typeof order === "string" ? order : order.id;
    const invoiceName = typeof order === "object" && order.invoice_number ? order.invoice_number : orderId.slice(0, 8);
    try {
      const blob = await apiClient.downloadOrderInvoiceBlob(orderId);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = blob?._filename || `invoice-${invoiceName}.pdf`;
      link.rel = "noopener";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err?.message || "Could not download PDF invoice.");
    }
  }

  async function downloadReceiptPdf(order) {
    setError("");
    const orderId = typeof order === "string" ? order : order.id;
    const reqTag = typeof order === "object" && order.req_id ? order.req_id : orderId.slice(0, 8);
    try {
      const blob = await apiClient.downloadOrderReceiptBlob(orderId);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = blob?._filename || `receipt-${reqTag}.pdf`;
      link.rel = "noopener";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err?.message || "Could not download PDF receipt.");
    }
  }

  const stats = [
    ["Total requests", orders.length, ClipboardList],
    ["Awaiting response", orders.filter(o => o.status === "requested").length, Clock3],
    ["In progress", orders.filter(o => ["confirmed", "ready"].includes(o.status)).length, Package],
    ["Handed over", orders.filter(o => o.status === "delivered").length, CheckCircle2],
  ];

  return <div className="space-y-5">
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{stats.map(([label,value,Icon]) => <div key={label} className="rounded-xl border bg-white p-4"><Icon size={18} className="text-green-700"/><p className="mt-3 text-2xl font-semibold text-[#193b27]">{loading ? "—" : value}</p><p className="mt-1 text-xs text-slate-500">{label}</p></div>)}</div>
    <section className="rounded-xl border bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-4"><div><h2 className="text-lg font-semibold">{owner ? "Marketplace requests" : "My Plant Requests"}</h2><p className="mt-1 text-sm text-slate-500">{owner ? "Review requests, verify payment status & ReqId, update tracking steps, and chat with farmers." : paymentMode === "demo" ? "Track your plant requests, pay via Demo Gateway or at nursery, download PDF receipts, and review nurseries." : "Track your plant requests, pay online via Razorpay or at nursery, download receipts, and review nurseries."}</p></div><Link href="/marketplace" className="text-sm font-medium text-green-800 underline">Browse marketplace</Link></div>
      {paymentMode === "demo" && (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
          <AlertTriangle size={14} className="shrink-0 text-amber-700" />
          DEMO PAYMENT - no real money is transferred in demo payment mode.
        </div>
      )}
      <div className="mt-4 rounded-lg bg-[#f2f8f3] p-3 text-xs leading-5 text-[#4d6853]">{owner ? "Batch stock deducts automatically when handover completes. Mark cash collected on handover for Pay at nursery requests." : "Batch stock is reserved on handover. You can pay online immediately or pay at the nursery on pickup/delivery."}</div>
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="mt-3 rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      <div className="mt-4 flex flex-wrap gap-2"><input value={search} onChange={e => setSearch(e.target.value)} placeholder={owner ? "Search ReqId, crop, variety or farmer" : "Search ReqId, crop, variety or nursery"} aria-label={owner ? "Search orders" : "Search plant requests"} className="min-w-[180px] flex-1 rounded-lg border px-3 py-2 text-sm"/><select value={status} onChange={e => setStatus(e.target.value)} aria-label="Filter by status" className="rounded-lg border bg-white px-3 py-2 text-sm"><option value="all">All statuses</option>{Object.entries(labels).map(([value,label]) => <option key={value} value={value}>{(!owner && value === "confirmed") ? "Accepted" : (!owner && value === "delivered") ? "Delivered" : label}</option>)}</select><button type="button" onClick={() => void load()} className="rounded-lg border px-3 py-2 text-sm text-green-800">Refresh</button><button type="button" disabled={loading || !visible.length} onClick={exportOrders} className="inline-flex items-center gap-2 rounded-lg border border-[#b9dcc2] bg-white px-3 py-2 text-sm font-medium text-green-800 disabled:opacity-50"><FileDown size={16}/> Download orders CSV</button></div>
      <p className="mt-2 text-xs text-slate-500">CSV includes the requests matching your search and status filter.</p>

      {loading ? <p className="mt-5 text-sm text-slate-500">{owner ? "Loading orders..." : "Loading your requests..."}</p> : !visible.length ? <p className="mt-5 rounded-lg border border-dashed p-5 text-sm text-slate-500">{orders.length ? "No requests match these filters." : owner ? "No marketplace requests yet." : "No plant requests yet. Browse the marketplace to request seedlings."}</p> : <div className="mt-4 space-y-4">
        {visible.map(o => {
          const timestamps = o.fulfilment_timestamps || {};
          const pStatus = o.payment_status || "unpaid";
          const paymentBadge = getPaymentBadge(o);
          const methodText = o.payment_method
            ? (o.payment_method === "pay_at_nursery" ? "Pay at nursery" : o.payment_method.toUpperCase())
            : (o.payment_option === "pay_at_nursery" ? "Pay at nursery" : "Online");
          const statusLabel = (!owner && o.status === "confirmed") ? "Accepted" : (!owner && o.status === "delivered") ? "Delivered" : (labels[o.status] || o.status);
          return (
            <article key={o.id} className="rounded-xl border border-[#e0eae1] p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs text-slate-500">
                    <span className="font-mono font-semibold text-[#0A5030]">{o.req_id || `Order ${o.id.slice(0, 8)}`}</span>
                    {" · "}
                    {new Date(o.created_at).toLocaleDateString("en-IN")}
                  </p>
                  <h3 className="mt-1 font-semibold text-[#1b452b]">{o.crop} - {o.variety}</h3>
                  <p className="mt-1 text-sm text-slate-600">{o.quantity} {o.unit === "tray" ? "trays" : "plants"} · {o.plants} plants · Batch {o.batch_id.slice(0, 8)}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`rounded-full px-3 py-1 text-xs font-semibold ${paymentBadge.tone}`}>
                    {paymentBadge.label}
                  </span>
                  <span className="rounded-full bg-[#edf6ed] px-3 py-1 text-xs font-semibold text-[#26683a]">{statusLabel}</span>
                </div>
              </div>

              {owner && pStatus === "paid" && !["pay_at_nursery", "cod"].includes(o.payment_method) && (
                <div className="mt-4 flex items-start gap-3 rounded-xl border border-[#b9dfc2] bg-[#eff9f1] p-3 text-sm text-[#16532f]" role="status">
                  <CheckCircle2 size={19} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <div>
                    <p className="font-semibold">Farmer paid online{methodText !== "Online" ? ` via ${methodText}` : ""}</p>
                    <p className="mt-1 text-xs leading-5">{o.amount_paid != null ? `${money(o.amount_paid)} · ` : ""}{o.payment_reference ? `Reference: ${o.payment_reference}` : "Payment confirmed"}{o.paid_at ? ` · ${new Date(o.paid_at).toLocaleString("en-IN")}` : ""}</p>
                    {String(o.payment_reference || "").startsWith("DEMO-") && <p className="mt-1 text-xs font-medium">Demo payment — no real money was transferred.</p>}
                  </div>
                </div>
              )}

              <div className="mt-3 grid gap-2 text-sm text-slate-600 sm:grid-cols-2">
                <p><strong className="text-slate-700">Total:</strong> {money(o.subtotal)}</p>
                <p><strong className="text-slate-700">Fulfilment:</strong> {o.fulfilment === "pickup" ? "Nursery pickup" : "Delivery requested"}</p>
                <p><strong className="text-slate-700">Payment method:</strong> {methodText}</p>
                <p><strong className="text-slate-700">Payment status:</strong> {paymentBadge.label}</p>
                {o.payment_reference && <p><strong className="text-slate-700">Payment ref:</strong> <span className="font-mono text-xs">{o.payment_reference}</span>{o.paid_at ? ` · ${new Date(o.paid_at).toLocaleString("en-IN")}` : ""}</p>}
                {o.amount_paid != null && <p><strong className="text-slate-700">Amount paid:</strong> {money(o.amount_paid)}</p>}
                {o.refund_reference && <p className="text-amber-800"><strong>Refund ref:</strong> <span className="font-mono text-xs">{o.refund_reference}</span>{o.refunded_at ? ` · ${new Date(o.refunded_at).toLocaleDateString("en-IN")}` : ""}</p>}
                {owner ? <>
                  <p><strong className="text-slate-700">Farmer:</strong> {o.farmer_name}</p>
                  <p><strong className="text-slate-700">Contact:</strong> {o.phone}</p>
                  {o.fulfilment === "delivery" && <p className="break-words sm:col-span-2"><strong className="text-slate-700">Address:</strong> {o.address}</p>}
                </> : <div className="space-y-1 break-words">
                  <p><strong className="text-slate-700">Nursery:</strong> {o.nursery_name || "Name not recorded"}</p>
                  <p><strong className="text-slate-700">Nursery contact:</strong> {o.nursery_contact}</p>
                </div>}
                {o.notes && <p className="break-words sm:col-span-2"><strong className="text-slate-700">Notes:</strong> {o.notes}</p>}
                {(o.rejection_reason || o.cancellation_reason) && (
                  <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800 sm:col-span-2">
                    <strong>Reason:</strong> {o.rejection_reason || o.cancellation_reason}
                  </p>
                )}
              </div>

              <div className="mt-3 rounded-lg border border-[#E2E8E3] bg-[#F7F9F7] p-3">
                <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[#0A5030]"><Truck size={14}/> {owner ? "Order timeline & tracking" : "Request timeline & tracking"}</p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                  {trackingSteps.map(([stepKey, stepLabel]) => {
                    const shownStep = (!owner && stepKey === "confirmed") ? "Accepted" : stepLabel;
                    const doneTime = timestamps[stepKey]
                      || (stepKey === "requested" ? o.created_at : null)
                      || (stepKey === "confirmed" && !["requested", "cancelled", "rejected"].includes(o.status) ? o.updated_at : null)
                      || (stepKey === "ready" && ["ready", "delivered"].includes(o.status) ? o.updated_at : null)
                      || (stepKey === "delivered" && o.status === "delivered" ? o.updated_at : null);
                    return (
                      <div key={stepKey} className={`rounded-md border px-2.5 py-2 text-xs ${doneTime ? "border-[#b9dcc2] bg-white text-[#0A5030]" : "border-slate-200 bg-slate-50 text-slate-400"}`}>
                        <p className="font-semibold">{shownStep}</p>
                        <p className="mt-0.5 text-[10px]">{doneTime ? new Date(doneTime).toLocaleDateString("en-IN") : "Pending"}</p>
                      </div>
                    );
                  })}
                </div>
                {o.tracking_note && <p className="mt-2 text-xs text-[#4d6853]">Tracking note: {o.tracking_note}</p>}
              </div>

              {!owner && ["unpaid", "failed", "processing", "pay_at_nursery", "pending_cod"].includes(pStatus) && ["requested", "confirmed", "ready"].includes(o.status) && (
                <section aria-label={`Payment options for ${o.req_id || o.crop}`} className="mt-4 rounded-xl border border-[#cfe3d3] bg-[#f6faf6] p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <span className="rounded-lg bg-[#e0f0e3] p-2.5 text-[#145c36]"><CreditCard size={18} aria-hidden="true" /></span>
                      <div>
                        <h4 className="text-sm font-semibold text-[#193f29]">Payment options</h4>
                        <p className="mt-1 text-xs leading-5 text-[#526b59]">Choose how you would like to pay for this request.</p>
                      </div>
                    </div>
                    <span className={`rounded-full px-3 py-1 text-xs font-semibold ${paymentBadge.tone}`}>{paymentBadge.label}</span>
                  </div>
                  <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
                    <label htmlFor={`payment-mode-${o.id}`} className="flex-1 text-xs font-semibold text-[#294b34]">
                      Payment mode
                      <select id={`payment-mode-${o.id}`} value={paymentSelections[o.id] || ""} onChange={e => setPaymentSelections(current => ({ ...current, [o.id]: e.target.value }))} className="mt-1.5 w-full rounded-lg border border-[#cbded0] bg-white px-3 py-2.5 text-sm text-[#193f29] outline-none focus:border-[#145c36] focus:ring-2 focus:ring-[#145c36]/15">
                        <option value="">Select payment mode</option>
                        <option value="online">Online — UPI, Net Banking or Card</option>
                        {["requested", "confirmed"].includes(o.status) && <option value="offline">Offline — pay at nursery</option>}
                      </select>
                    </label>
                    <button type="button" disabled={Boolean(busy) || paymentConfigQuery.isLoading || !paymentSelections[o.id]} onClick={() => {
                      if (paymentSelections[o.id] === "online") void payOnline(o);
                      else if (["pay_at_nursery", "pending_cod"].includes(pStatus)) setNotice(`Request ${o.req_id || o.id.slice(0, 8)} is already set to pay at the nursery.`);
                      else void switchToNursery(o);
                    }} className="rounded-lg bg-[#145c36] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0d482a] disabled:cursor-not-allowed disabled:opacity-50">
                      {busy === o.id ? "Updating..." : paymentSelections[o.id] === "online" ? "Continue to payment" : paymentSelections[o.id] === "offline" ? "Confirm offline payment" : "Continue"}
                    </button>
                  </div>
                  <p className="mt-3 text-xs leading-5 text-[#617869]">{paymentSelections[o.id] === "online" ? (paymentMode === "demo" ? "Demo payment only. No real money will be charged." : "Choose your payment method on the next screen.") : paymentSelections[o.id] === "offline" ? "Pay the nursery when you collect or receive your plants." : "Your current payment status is shown above. Select an option to continue."}</p>
                </section>
              )}

              <div className="mt-4 flex flex-wrap gap-2">
                {!owner && (
                  <button type="button" onClick={() => void downloadReceiptPdf(o)} className="inline-flex items-center gap-1 rounded-lg border border-[#b9dcc2] px-3 py-2 text-xs font-semibold text-[#0A5030]">
                    <FileDown size={13}/> Download receipt
                  </button>
                )}
                {(["confirmed", "ready", "delivered"].includes(o.status) || pStatus === "refunded") && (
                  <button type="button" onClick={() => void downloadInvoicePdf(o)} className="inline-flex items-center gap-1 rounded-lg border border-[#b9dcc2] px-3 py-2 text-xs font-semibold text-[#0A5030]">
                    <FileDown size={13}/> PDF Invoice
                  </button>
                )}
                {!owner && <button type="button" onClick={() => downloadOrderDocument(o)} className="rounded-lg border border-green-200 px-3 py-2 text-xs font-semibold text-green-800">Download summary</button>}
                {owner && o.status === "requested" && (
                  <span className="inline-flex items-center rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800">
                    PDF Invoice unlocks on confirmation
                  </span>
                )}
                {!owner && o.status === "requested" && pStatus === "pay_at_nursery" && (
                  <span className="inline-flex items-center rounded-lg bg-blue-50 px-2.5 py-1.5 text-xs font-medium text-blue-800">
                    PDF invoice unlocks after nursery confirms
                  </span>
                )}
                {(o.status !== "requested" || ["paid", "failed", "processing"].includes(pStatus)) && (
                  <button type="button" onClick={() => void togglePaymentHistory(o.id)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50">
                    {openAttempts[o.id] ? "Hide payment log" : "Payment log"}
                  </button>
                )}
                {owner && ["confirmed", "ready"].includes(o.status) && !timestamps.packed && (
                  <button type="button" disabled={Boolean(busy)} onClick={() => void updateTracking(o, "packed")} className="rounded-lg border border-[#b9dcc2] bg-white px-3 py-2 text-xs font-semibold text-[#0A5030] disabled:opacity-50">Mark packed</button>
                )}
                {owner && ["confirmed", "ready"].includes(o.status) && !timestamps.dispatched && (
                  <button type="button" disabled={Boolean(busy)} onClick={() => void updateTracking(o, "dispatched")} className="rounded-lg border border-[#b9dcc2] bg-white px-3 py-2 text-xs font-semibold text-[#0A5030] disabled:opacity-50">Mark dispatched</button>
                )}
                {(owner ? actions[o.status] || [] : o.status === "requested" ? [["cancelled", "Cancel request"]] : []).map(([next,label]) => (
                  <button type="button" key={next} disabled={Boolean(busy)} onClick={() => void update(o, next)} className={`rounded-lg border px-3 py-2 text-xs font-semibold disabled:opacity-50 ${["rejected", "cancelled"].includes(next) ? "border-red-200 text-red-700" : "border-green-200 bg-green-50 text-green-800"}`}>
                    {busy === o.id ? "Updating..." : label}
                  </button>
                ))}
                {owner && o.status === "ready" && ["pay_at_nursery", "pending_cod"].includes(pStatus) && (
                  <button type="button" disabled={Boolean(busy)} onClick={() => void update(o, "delivered", "", true)} className="rounded-lg bg-[#0A5030] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
                    Cash collected &amp; complete handover
                  </button>
                )}
              </div>

              {owner && rejectDraft?.id === o.id && (
                <form
                  onSubmit={(e) => { e.preventDefault(); void update(o, "rejected", rejectDraft.reason.trim() || "Declined by nursery"); }}
                  className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-red-200 bg-red-50/70 p-3 text-xs"
                >
                  <input
                    className="min-w-[200px] flex-1 rounded-lg border bg-white px-2.5 py-1.5"
                    placeholder="Reason for declining (optional, shown to farmer)"
                    maxLength={300}
                    value={rejectDraft.reason}
                    onChange={(e) => setRejectDraft({ ...rejectDraft, reason: e.target.value })}
                  />
                  <button type="submit" disabled={Boolean(busy)} className="rounded-lg bg-red-700 px-3 py-1.5 font-semibold text-white disabled:opacity-50">Confirm decline</button>
                  <button type="button" onClick={() => setRejectDraft(null)} className="rounded-lg border bg-white px-2.5 py-1.5 text-slate-600">Cancel</button>
                </form>
              )}

              {openAttempts[o.id] && (
                <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                  <p className="font-semibold text-slate-700">Payment attempts</p>
                  {!(attemptsByOrder[o.id] || []).length ? (
                    <p className="mt-1 text-slate-500">No online or COD payment attempts recorded yet.</p>
                  ) : (
                    <ul className="mt-1.5 space-y-1">
                      {(attemptsByOrder[o.id] || []).map((att) => (
                        <li key={att.attempt_id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-white px-2.5 py-1.5">
                          <span>{att.masked_instrument || att.method} · <strong className="uppercase">{att.status}</strong>{att.failure_reason ? ` (${att.failure_reason})` : ""}</span>
                          <span className="font-mono text-[11px] text-slate-500">{att.transaction_id || att.updated_at?.slice(0, 16)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {!owner && o.status === "delivered" && !o.reviewed && !reviewedOrders[o.id] && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#d5e9d8] bg-[#f5faf5] p-4"><div><p className="text-sm font-semibold text-[#174c2d]">Your request was delivered</p><p className="mt-1 text-xs text-slate-600">Share your experience with this nursery.</p></div><button type="button" onClick={() => setReviewOrder(o)} className="inline-flex items-center gap-2 rounded-lg bg-[#145c36] px-4 py-2 text-sm font-semibold text-white"><Star size={16}/> Rate &amp; review</button></div>
              )}
              {(o.reviewed || reviewedOrders[o.id]) && <p className="mt-2 text-xs font-medium text-[#0A5030]">Review submitted for this order.</p>}

              <EnquiryThread
                threadType="orders"
                threadId={o.id}
                unreadCount={owner ? (o.nursery_unread || 0) : (o.farmer_unread || 0)}
                onRead={markThreadRead}
              />
            </article>
          );
        })}
      </div>}
    </section>
    {reviewOrder && <ReviewForm order={reviewOrder} onClose={() => setReviewOrder(null)} onSubmitted={(id, rating) => { setReviewedOrders(r => ({ ...r, [id]: true })); setOrders(cur => cur.map(it => it.id === id ? { ...it, reviewed: true, review_rating: rating } : it)); setReviewOrder(null); void invalidateDomainQueries(queryClient, [QUERY_KEYS.marketplaceOrders, QUERY_KEYS.marketplaceListings, QUERY_KEYS.publicNurseries]); setNotice("Thank you for reviewing this nursery!"); }}/>} 
    {paymentMode === "demo" && payingOrder && (
      <DemoPaymentModal
        order={payingOrder}
        onClose={() => setPayingOrder(null)}
        onDownloadReceipt={(ord) => downloadReceiptPdf(ord)}
        onDownloadInvoice={(ord) => downloadInvoicePdf(ord)}
        onCompleted={async (res) => {
          const orderId = payingOrder?.id;
          if (orderId && res?.payment_status) {
            setOrders(current => current.map(item => item.id === orderId ? { ...item, ...res, payment_option: res.payment_status === "pay_at_nursery" ? "pay_at_nursery" : "online" } : item));
            setPaymentSelections(current => ({ ...current, [orderId]: "" }));
          }
          setNotice(res?.switched_to_nursery || res?.payment_status === "pay_at_nursery" ? "Switched to Pay at nursery." : `Demo payment succeeded for ${payingOrder?.req_id || "this request"}!`);
          setAttemptsByOrder((cur) => {
            if (!payingOrder?.id) return cur;
            const copy = { ...cur };
            delete copy[payingOrder.id];
            return copy;
          });
          await invalidateDomainQueries(queryClient, [QUERY_KEYS.marketplaceOrders]);
          await load(true);
        }}
      />
    )}
  </div>;
}

export default function OrdersPage() {
  const { isLoading, isAuthenticated, role, uid } = useAuth();
  const [batches, setBatches] = useState([]), [batchError, setBatchError] = useState("");
  const owner = isAuthenticated && role === "nursery";
  const loadBatches = useCallback(async () => { try { setBatches(await apiClient.listNurseryBatches()); setBatchError(""); } catch (err) { setBatchError(err.message); } }, []);
  useEffect(() => { if (owner) void loadBatches(); }, [owner, loadBatches]);
  if (isLoading) return <p>Loading requests...</p>;
  if (!isAuthenticated) return <div className="space-y-4"><PageHeader title="My Requests" description="Sign in to view your plant requests."/><Link href="/login" className="text-green-800 underline">Sign in</Link></div>;
  if (!owner && role !== "farmer") return <div><PageHeader title="My Requests" description="Plant requests are available to farmer and nursery owner accounts."/></div>;
  return <div className="space-y-6"><PageHeader title={owner ? "Orders and fulfilment" : "My Requests"} description={owner ? "Manage marketplace requests, ReqIds, payment statuses, and nursery orders." : "Track your plant requests, payments, fulfilment stages, and nursery responses."} breadcrumbs={[{label: "Home", href: "/"}, {label: owner ? "Orders" : "My Requests"}]}/><MarketplaceOrders key={`${uid}:${role}`} owner={owner} onStockChange={loadBatches}/>{owner && <><div><h2 className="text-lg font-semibold">Other nursery orders</h2><p className="mt-1 text-sm text-slate-500">Orders entered manually and logistics issues are managed separately below.</p></div>{batchError && <p role="alert" className="text-sm text-red-700">{batchError}</p>}<OrdersPanel batches={batches} onStockChange={loadBatches}/></>}</div>;
}
