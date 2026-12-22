"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Bell, Check, CheckCircle2, Copy, CreditCard, FileDown, Info, LocateFixed, Plus, RefreshCw, Search, Sprout, Store, Trash2, Wallet, X } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { DemoPaymentModal } from "@/features/orders/demo-payment-modal";
import { PAYMENT_STATUS_META } from "@/features/orders/payment-validators";
import { MarketplaceCard } from "@/features/nursery/marketplace-card";
import { ListingManager } from "@/features/nursery/listing-manager";
import { isEligibleListingBatch, validateListingForm } from "@/features/nursery/listing-validation";
import { useAuth } from "@/features/auth/auth-context";
import { useNotifications } from "@/features/notifications/notification-context";
import { apiClient } from "@/lib/api-client";
import { QUERY_KEYS, invalidateDomainQueries } from "@/lib/domain-queries";

const input = "mt-1.5 w-full rounded-xl border border-[#dce6dd] bg-white px-3 py-2.5 text-sm font-normal text-[#253b2d] outline-none transition focus:border-[#238356] focus:ring-2 focus:ring-[#d4eddd] disabled:bg-slate-100";
const emptyForm = { batch_id: "", price_per_plant: "", price_per_tray: "", minimum_plants: "1", contact: "", published: true };
const PAGE_SIZE = 12;

export default function MarketplacePage() {
  const queryClient = useQueryClient();
  const { isAuthenticated, isLoading: authLoading, role, user } = useAuth();
  const { refresh: refreshNotifications } = useNotifications();
  const formRef = useRef(null);
  const orderRef = useRef(null);

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Public catalog filters & sort
  const [search, setSearch] = useState("");
  const [crop, setCrop] = useState("all");
  const [category, setCategory] = useState("all");
  const [stateFilter, setStateFilter] = useState("all");
  const [districtFilter, setDistrictFilter] = useState("all");
  const [stage, setStage] = useState("all");
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [inStockOnly, setInStockOnly] = useState(true);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [deliveryOnly, setDeliveryOnly] = useState(false);
  const [sortBy, setSortBy] = useState("crop");
  const [coords, setCoords] = useState(null);
  const [page, setPage] = useState(1);

  useEffect(() => {
    const query = new URLSearchParams(window.location.search).get("search");
    if (query) setSearch(query.slice(0, 150));
  }, []);

  const [editing, setEditing] = useState(false);
  const [editingBatch, setEditingBatch] = useState(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyForm);

  const [orderForm, setOrderForm] = useState(null);
  const [ordering, setOrdering] = useState(false);
  const [payingOrder, setPayingOrder] = useState(null);
  const [successRequest, setSuccessRequest] = useState(null);
  const [copiedReqId, setCopiedReqId] = useState(false);
  const [quantities, setQuantities] = useState({});
  const [units, setUnits] = useState({});

  const [wishCrop, setWishCrop] = useState("");
  const [wishVariety, setWishVariety] = useState("");

  const isOwner = isAuthenticated && role === "nursery";
  const isFarmer = isAuthenticated && role === "farmer";

  const catalogQuery = useQuery({
    queryKey: [...QUERY_KEYS.marketplaceListings, { lat: coords?.lat || null, lng: coords?.lng || null }],
    queryFn: () => apiClient.listMarketplace(coords ? { lat: coords.lat, lng: coords.lng } : {}),
  });

  const batchesQuery = useQuery({
    queryKey: QUERY_KEYS.nurseryBatches,
    queryFn: () => apiClient.listNurseryBatches(),
    enabled: !authLoading && isOwner,
  });

  const myListingsQuery = useQuery({
    queryKey: QUERY_KEYS.myListings,
    queryFn: () => apiClient.listMyListings(),
    enabled: !authLoading && isOwner,
  });

  const wishlistQuery = useQuery({
    queryKey: QUERY_KEYS.wishlist,
    queryFn: () => apiClient.listWishlist().catch(() => []),
    enabled: !authLoading && isFarmer,
  });

  const alertsQuery = useQuery({
    queryKey: QUERY_KEYS.alerts,
    queryFn: () => apiClient.listRestockAlerts().catch(() => []),
    enabled: !authLoading && isFarmer,
  });

  const paymentConfigQuery = useQuery({
    queryKey: QUERY_KEYS.paymentConfig,
    queryFn: () => apiClient.getPaymentConfig().catch(() => ({ payment_mode: "demo", demo_payments_enabled: true })),
    enabled: !authLoading && isFarmer,
  });
  const paymentMode = paymentConfigQuery.data?.payment_mode || "demo";

  const items = useMemo(() => (Array.isArray(catalogQuery.data) ? catalogQuery.data : []), [catalogQuery.data]);
  const batches = useMemo(() => (Array.isArray(batchesQuery.data) ? batchesQuery.data : []), [batchesQuery.data]);
  const mine = useMemo(() => (Array.isArray(myListingsQuery.data) ? myListingsQuery.data : []), [myListingsQuery.data]);
  const wishlist = useMemo(() => (Array.isArray(wishlistQuery.data) ? wishlistQuery.data : []), [wishlistQuery.data]);
  const restockAlerts = useMemo(() => (Array.isArray(alertsQuery.data) ? alertsQuery.data : []), [alertsQuery.data]);

  const loading = catalogQuery.isLoading;
  const catalogError = catalogQuery.isError;

  const crops = useMemo(() => [...new Set(items.map((item) => item.crop).filter(Boolean))].sort(), [items]);
  const categories = useMemo(
    () => [...new Set(items.flatMap((item) => item.categories || []).filter(Boolean))].sort(),
    [items]
  );
  const states = useMemo(() => [...new Set(items.map((item) => item.state).filter(Boolean))].sort(), [items]);
  const districts = useMemo(
    () => [...new Set(items.filter((i) => stateFilter === "all" || i.state === stateFilter).map((item) => item.district).filter(Boolean))].sort(),
    [items, stateFilter]
  );

  const filtered = useMemo(() => {
    const term = search.toLowerCase().trim();
    const minP = minPrice !== "" && Number.isFinite(Number(minPrice)) ? Number(minPrice) : null;
    const maxP = maxPrice !== "" && Number.isFinite(Number(maxPrice)) ? Number(maxPrice) : null;
    const list = items.filter((item) => {
      if (crop !== "all" && item.crop !== crop) return false;
      if (category !== "all" && !(item.categories || []).includes(category)) return false;
      if (stateFilter !== "all" && item.state !== stateFilter) return false;
      if (districtFilter !== "all" && item.district !== districtFilter) return false;
      if (stage !== "all" && (stage === "ready" ? item.growth_stage !== "ready" : item.growth_stage === "ready")) return false;
      if (inStockOnly && Number(item.plant_count || 0) <= 0) return false;
      if (verifiedOnly && !item.verified) return false;
      if (deliveryOnly && !item.delivery_available) return false;
      const p = Number(item.price_per_plant || 0);
      if (minP !== null && p < minP) return false;
      if (maxP !== null && p > maxP) return false;
      if (term) {
        const haystack = `${item.crop} ${item.variety} ${item.nursery_name || ""} ${item.district || ""} ${item.state || ""} ${item.space || ""} ${item.section || ""}`.toLowerCase();
        if (!haystack.includes(term)) return false;
      }
      return true;
    });

    const sorted = [...list];
    if (sortBy === "price_asc") sorted.sort((a, b) => Number(a.price_per_plant) - Number(b.price_per_plant));
    else if (sortBy === "price_desc") sorted.sort((a, b) => Number(b.price_per_plant) - Number(a.price_per_plant));
    else if (sortBy === "rating") sorted.sort((a, b) => Number(b.average_rating || 0) - Number(a.average_rating || 0));
    else if (sortBy === "distance") sorted.sort((a, b) => Number(a.distance_km ?? 999999) - Number(b.distance_km ?? 999999));
    else if (sortBy === "newest") sorted.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
    else sorted.sort((a, b) => String(a.crop || "").localeCompare(String(b.crop || "")));
    return sorted;
  }, [items, crop, category, stateFilter, districtFilter, stage, minPrice, maxPrice, inStockOnly, verifiedOnly, deliveryOnly, search, sortBy]);

  useEffect(() => { setPage(1); }, [search, crop, category, stateFilter, districtFilter, stage, minPrice, maxPrice, inStockOnly, verifiedOnly, deliveryOnly, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paginatedItems = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  function useBrowserLocation() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setError("Geolocation is not supported in this browser.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setSortBy("distance");
        setError("");
      },
      () => setError("Could not read your browser location for distance sorting.")
    );
  }

  function edit(listing) {
    setEditingBatch(listing?.batch_id || null);
    setForm(
      listing
        ? {
            batch_id: listing.batch_id,
            price_per_plant: String(listing.price_per_plant),
            price_per_tray: listing.price_per_tray == null ? "" : String(listing.price_per_tray),
            minimum_plants: String(listing.minimum_plants),
            contact: listing.contact,
            published: listing.published,
          }
        : { ...emptyForm, contact: user?.nursery_details?.phone_number || user?.phone_number || "" }
    );
    setEditing(true);
    setNotice("");
    setError("");
    requestAnimationFrame(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  async function save(e) {
    e.preventDefault();
    const targetBatch = batches.find((b) => b.id === form.batch_id);
    const validationMsg = validateListingForm(form, targetBatch);
    if (validationMsg) {
      setError(validationMsg);
      return;
    }
    setSaving(true);
    setError("");
    try {
      await apiClient.saveMarketplaceListing({
        ...form,
        price_per_plant: Number(form.price_per_plant),
        price_per_tray: form.price_per_tray ? Number(form.price_per_tray) : null,
        minimum_plants: Number(form.minimum_plants),
        contact: form.contact.trim(),
      });
      await invalidateDomainQueries(queryClient, [QUERY_KEYS.marketplaceListings, QUERY_KEYS.myListings, QUERY_KEYS.publicNurseries]);
      setEditing(false);
      setEditingBatch(null);
      setNotice("Listing saved.");
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function bulk(action, targets) {
    setSaving(true);
    setError("");
    setNotice("");
    const succeeded = [];
    const failures = [];
    for (const listing of targets) {
      try {
        if (action === "remove") await apiClient.deleteMarketplaceListing(listing.batch_id);
        else await apiClient.setMarketplaceVisibility(listing.batch_id, action === "publish");
        succeeded.push(listing.batch_id);
      } catch (err) {
        failures.push(`${listing.crop || listing.batch_id.slice(0, 8)}: ${err.message}`);
      }
    }
    if (succeeded.length) {
      if (succeeded.includes(editingBatch)) {
        setEditing(false);
        setEditingBatch(null);
      }
      setNotice(`${succeeded.length} listing${succeeded.length === 1 ? "" : "s"} ${action === "remove" ? "removed" : action === "hide" ? "hidden" : "published"}.`);
      await invalidateDomainQueries(queryClient, [QUERY_KEYS.marketplaceListings, QUERY_KEYS.myListings, QUERY_KEYS.publicNurseries]);
    }
    if (failures.length) setError(failures.join(" "));
    setSaving(false);
    return succeeded;
  }

  function startOrder(item, quantity, unit) {
    setError("");
    setNotice("");
    if (!isAuthenticated || role !== "farmer") {
      setError("Sign in with a farmer account to request seedlings.");
      return;
    }
    const plants = quantity * (unit === "tray" ? item.plants_per_tray : 1);
    if (!Number.isInteger(quantity) || plants < item.minimum_plants || plants > item.plant_count) {
      setError("Choose a whole-number quantity within the listed minimum and available plant stock.");
      return;
    }
    setOrderForm({
      request_id: crypto.randomUUID().replaceAll("-", ""),
      listing_id: item.id,
      expected_unit_price: unit === "tray" ? item.price_per_tray : item.price_per_plant,
      item,
      quantity,
      unit,
      farmer_name: user?.display_name || "",
      phone: user?.phone_number || "",
      fulfilment: "pickup",
      address: "",
      notes: "",
      payment_option: "",
    });
  }

  function updateOrderUnit(nextUnit) {
    setOrderForm((current) => {
      if (!current) return null;
      const expectedPrice = nextUnit === "tray" ? current.item.price_per_tray : current.item.price_per_plant;
      return { ...current, unit: nextUnit, expected_unit_price: expectedPrice };
    });
  }

  async function downloadReceipt(order) {
    try {
      const blob = await apiClient.downloadOrderReceiptBlob(order.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = blob?._filename || `receipt-${order.req_id || order.id.slice(0, 8)}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err?.message || "Could not download receipt PDF.");
    }
  }

  async function copyReqIdText(reqId) {
    try {
      await navigator.clipboard.writeText(reqId);
      setCopiedReqId(true);
      window.setTimeout(() => setCopiedReqId(false), 1800);
    } catch {}
  }

  async function submitOrder(event) {
    event.preventDefault();
    if (!orderForm) return;
    const qty = Number(orderForm.quantity);
    const plants = qty * (orderForm.unit === "tray" ? orderForm.item.plants_per_tray : 1);
    if (!Number.isInteger(qty) || qty < 1) {
      setError("Enter a whole-number quantity of at least 1.");
      return;
    }
    if (plants < orderForm.item.minimum_plants) {
      setError(`Request must be at least ${orderForm.item.minimum_plants} plants.`);
      return;
    }
    if (plants > orderForm.item.plant_count) {
      setError(`Only ${orderForm.item.plant_count} plants are currently available in this batch.`);
      return;
    }
    const phoneDigits = String(orderForm.phone || "").replace(/\D/g, "");
    if (phoneDigits.length < 7 || phoneDigits.length > 15) {
      setError("Enter a valid contact phone number (7 to 15 digits).");
      return;
    }
    if (orderForm.fulfilment === "delivery" && !orderForm.address.trim()) {
      setError("Enter a delivery address.");
      return;
    }
    if (!["pay_at_nursery", "online"].includes(orderForm.payment_option)) {
      setError("Choose a payment option: Pay at nursery or Pay online.");
      return;
    }
    setOrdering(true);
    setError("");
    try {
      const { item, ...payload } = orderForm;
      const created = await apiClient.createMarketplaceOrder({
        ...payload,
        quantity: qty,
        address: orderForm.fulfilment === "delivery" ? orderForm.address.trim() : "",
      });
      await invalidateDomainQueries(queryClient, [QUERY_KEYS.marketplaceOrders, QUERY_KEYS.nurseryBatches]);
      setOrderForm(null);
      void refreshNotifications();
      if (payload.payment_option === "pay_at_nursery") {
        setSuccessRequest(created);
        setNotice(`Request placed (${created.req_id || created.id.slice(0, 8)}). Track progress in My Requests.`);
      } else if (paymentMode === "demo") {
        setPayingOrder(created);
      } else {
        setNotice(`Request placed (${created.req_id || created.id.slice(0, 8)}). Complete payment from My Requests.`);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setOrdering(false);
    }
  }

  async function followItem(item) {
    setError("");
    setNotice("");
    try {
      const saved = await apiClient.followWishlist({ crop: item.crop, variety: item.variety || "", listing_id: item.id });
      await invalidateDomainQueries(queryClient, [QUERY_KEYS.wishlist]);
      setNotice(`Followed ${item.crop} ${item.variety || ""} for restock alerts.`);
      return saved;
    } catch (err) {
      setError(err.message);
    }
  }

  async function submitWishlistForm(event) {
    event.preventDefault();
    if (!wishCrop.trim()) return;
    setError("");
    setNotice("");
    try {
      const saved = await apiClient.followWishlist({ crop: wishCrop.trim(), variety: wishVariety.trim() });
      setWishCrop("");
      setWishVariety("");
      await invalidateDomainQueries(queryClient, [QUERY_KEYS.wishlist]);
      setNotice(`Watching ${saved.crop} for new listings and restocks.`);
    } catch (err) {
      setError(err.message);
    }
  }

  async function removeWish(id) {
    try {
      await apiClient.unfollowWishlist(id);
      await invalidateDomainQueries(queryClient, [QUERY_KEYS.wishlist]);
    } catch (err) {
      setError(err.message);
    }
  }

  async function readRestockAlert(id) {
    try {
      await apiClient.markRestockAlertRead(id);
      await invalidateDomainQueries(queryClient, [QUERY_KEYS.alerts]);
    } catch {}
  }

  const readyCount = items.filter((item) => item.growth_stage === "ready").length;
  const clearFilters = () => {
    setSearch("");
    setCrop("all");
    setCategory("all");
    setStateFilter("all");
    setDistrictFilter("all");
    setStage("all");
    setMinPrice("");
    setMaxPrice("");
    setInStockOnly(true);
    setVerifiedOnly(false);
    setDeliveryOnly(false);
    setSortBy("crop");
  };

  const availableBatches = batches.filter((batch) => isEligibleListingBatch(batch, mine, editingBatch));
  const formBatch = batches.find((b) => b.id === form.batch_id);
  const orderPlants = orderForm ? Number(orderForm.quantity || 0) * (orderForm.unit === "tray" ? orderForm.item.plants_per_tray : 1) : 0;
  const orderSubtotal = orderForm ? (Number(orderForm.quantity || 0) * Math.round(Number(orderForm.expected_unit_price || 0) * 100)) / 100 : 0;

  return (
    <div className="space-y-6 pb-8">
      <PageHeader
        title="Seedling marketplace"
        description="Discover nursery-grown seedlings and find the right variety for your farm."
        breadcrumbs={[{ label: "Home", href: "/" }, { label: "Marketplace" }]}
        actions={
          <div className="flex flex-wrap gap-2">
            {isAuthenticated && (
              <Link href="/orders" className="inline-flex items-center rounded-xl border border-[#cfdfd2] bg-white px-4 py-2.5 text-sm font-semibold text-[#145c36]">
                {isOwner ? "Order requests" : "My Requests"}
              </Link>
            )}
            {isOwner && (
              <>
                <Link href="/my-listings" className="inline-flex items-center gap-1 rounded-xl border border-[#cfdfd2] bg-white px-4 py-2.5 text-sm font-semibold text-[#145c36]">
                  My Listings
                </Link>
                <button type="button" onClick={() => edit(null)} className="inline-flex items-center gap-2 rounded-xl bg-[#145c36] px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#0a4928]">
                  <Plus size={16} /> Publish a batch
                </button>
              </>
            )}
          </div>
        }
      />

      <section className="relative overflow-hidden rounded-2xl bg-[#174b31] px-6 py-7 text-white sm:px-8 sm:py-8">
        <div aria-hidden="true" className="absolute -right-12 -top-20 h-64 w-64 rounded-full border-[38px] border-white/[0.06]" />
        <div aria-hidden="true" className="absolute bottom-0 right-1/4 h-24 w-24 rounded-full bg-[#beddb5]/[0.07] blur-2xl" />
        <div className="relative flex flex-wrap items-end justify-between gap-6">
          <div className="max-w-xl">
            <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-[#c4e0bd]"><Sprout size={15} /> Grown with care</p>
            <h2 className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">Find your next seedlings</h2>
            <p className="mt-2 max-w-lg text-sm leading-6 text-[#d7e8d8]">Compare verified nurseries, ratings, growing stages, delivery availability, and tray/plant prices.</p>
          </div>
          <div className="flex gap-8 border-white/20 sm:border-l sm:pl-8">
            <div><p className="text-2xl font-semibold">{loading ? "—" : items.length}</p><p className="mt-1 text-xs text-[#c8dfcd]">Live listings</p></div>
            <div><p className="text-2xl font-semibold">{loading ? "—" : readyCount}</p><p className="mt-1 text-xs text-[#c8dfcd]">Ready batches</p></div>
          </div>
        </div>
      </section>

      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>}
      {notice && <div role="status" className="rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-800">{notice}</div>}

      {orderForm && (
        <div role="dialog" aria-modal="true" aria-label="Request this plant" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4">
          <section ref={orderRef} className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-[#d7e8d9] bg-white p-5 shadow-2xl sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#26683a]">New Plant Request</p>
                <h2 className="mt-0.5 text-lg font-semibold text-[#1a3826]">{orderForm.item.crop} - {orderForm.item.variety}</h2>
                <p className="text-xs text-slate-500">{orderForm.item.nursery_name || "Registered Nursery"}</p>
              </div>
              <button type="button" disabled={ordering} onClick={() => setOrderForm(null)} aria-label="Close request modal" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100">
                <X size={18} />
              </button>
            </div>
            {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
            <div className="mt-3 rounded-xl bg-[#f4f9f4] p-3 text-sm text-[#2d4a36]">
              <p>
                {orderForm.quantity} {orderForm.unit === "tray" ? "trays" : "plants"} ({orderPlants.toLocaleString("en-IN")} plants) · Total{" "}
                <strong className="text-[#145c36]">{new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(orderSubtotal)}</strong>
              </p>
              <p className="mt-1 text-xs text-[#5d7764]">
                Available in batch: {Number(orderForm.item.plant_count || 0).toLocaleString("en-IN")} plants · Minimum: {orderForm.item.minimum_plants} plants
              </p>
            </div>
            <form onSubmit={submitOrder} className="mt-4 grid gap-4 sm:grid-cols-2">
              <label className="text-sm font-medium">
                Quantity
                <input
                  required
                  type="number"
                  min="1"
                  step="1"
                  className={input}
                  value={orderForm.quantity}
                  onChange={(e) => setOrderForm({ ...orderForm, quantity: e.target.value })}
                />
              </label>
              <label className="text-sm font-medium">
                Unit
                <select className={input} value={orderForm.unit} onChange={(e) => updateOrderUnit(e.target.value)}>
                  <option value="plant">Plants (₹{Number(orderForm.item.price_per_plant).toFixed(2)}/plant)</option>
                  {orderForm.item.price_per_tray && orderForm.item.plants_per_tray && (
                    <option value="tray">Full trays (₹{Number(orderForm.item.price_per_tray).toFixed(2)}/tray · {orderForm.item.plants_per_tray} plants)</option>
                  )}
                </select>
              </label>
              <label className="text-sm font-medium">Your name<input required maxLength={120} className={input} value={orderForm.farmer_name} onChange={(e) => setOrderForm({ ...orderForm, farmer_name: e.target.value })} /></label>
              <label className="text-sm font-medium">Phone number<input required minLength={7} maxLength={40} className={input} value={orderForm.phone} onChange={(e) => setOrderForm({ ...orderForm, phone: e.target.value })} /></label>
              <label className="text-sm font-medium sm:col-span-2">
                Fulfilment
                <select className={input} value={orderForm.fulfilment} onChange={(e) => setOrderForm({ ...orderForm, fulfilment: e.target.value, address: e.target.value === "delivery" ? orderForm.address : "" })}>
                  <option value="pickup">Nursery pickup</option>
                  <option value="delivery">Delivery to farm</option>
                </select>
              </label>
              {orderForm.fulfilment === "delivery" && (
                <label className="text-sm font-medium sm:col-span-2">Delivery address<input required maxLength={500} className={input} value={orderForm.address} onChange={(e) => setOrderForm({ ...orderForm, address: e.target.value })} /></label>
              )}
              <div className="space-y-2 sm:col-span-2">
                <p className="text-sm font-medium text-[#1a3826]">Payment option <span className="text-red-600">*</span></p>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setOrderForm({ ...orderForm, payment_option: "pay_at_nursery" })}
                    className={`flex items-start gap-2.5 rounded-xl border p-3 text-left text-xs transition ${orderForm.payment_option === "pay_at_nursery" ? "border-[#145c36] bg-[#edf7ed] text-[#145c36]" : "border-[#dce6dd] bg-white text-slate-700 hover:bg-slate-50"}`}
                  >
                    <Wallet size={16} className="mt-0.5 shrink-0" />
                    <div>
                      <p className="font-semibold">Offline — Pay at nursery</p>
                      <p className="mt-0.5 text-[11px] opacity-80">Pay when picking up or receiving seedlings.</p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setOrderForm({ ...orderForm, payment_option: "online" })}
                    className={`flex items-start gap-2.5 rounded-xl border p-3 text-left text-xs transition ${orderForm.payment_option === "online" ? "border-[#145c36] bg-[#edf7ed] text-[#145c36]" : "border-[#dce6dd] bg-white text-slate-700 hover:bg-slate-50"}`}
                  >
                    <CreditCard size={16} className="mt-0.5 shrink-0" />
                    <div>
                      <p className="font-semibold">Online — Pay online</p>
                      <p className="mt-0.5 text-[11px] opacity-80">UPI QR, UPI ID, Net Banking or Card.</p>
                    </div>
                  </button>
                </div>
                {orderForm.payment_option === "online" && <p className="text-xs text-slate-600">After you send the request, choose UPI, Net Banking or Card. Demo UPI MPIN: 1234. No real money is charged in demo mode.</p>}
              </div>
              <label className="text-sm font-medium sm:col-span-2">Notes (optional)<textarea maxLength={500} className={input} value={orderForm.notes} onChange={(e) => setOrderForm({ ...orderForm, notes: e.target.value })} /></label>
              <div className="flex flex-wrap gap-3 sm:col-span-2">
                <button disabled={ordering} className="flex-1 rounded-xl bg-[#145c36] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                  {ordering ? "Sending request..." : orderForm.payment_option === "online" ? "Send request & pay online" : "Send request"}
                </button>
                <button type="button" disabled={ordering} onClick={() => setOrderForm(null)} className="rounded-xl border px-4 py-2.5 text-sm text-slate-600">Cancel</button>
              </div>
            </form>
          </section>
        </div>
      )}

      {isOwner && (
        <section className="rounded-2xl border border-[#dce8df] bg-white p-5 shadow-[0_4px_18px_rgba(23,62,38,0.04)] sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#edf6ec] text-[#286943]"><Store size={20} /></div>
              <div>
                <h2 className="text-lg font-semibold text-[#1a3826]">Your listings</h2>
                <p className="mt-1 text-sm text-[#75847a]">Manage published batches, live stock statuses, and farmer order counts.</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href="/my-listings" className="inline-flex items-center gap-1.5 rounded-lg border border-[#dce8df] px-3 py-2 text-sm font-medium text-[#316a45] hover:bg-[#f4f9f4]">Open My Listings <ArrowUpRight size={15} /></Link>
              <Link href="/seedlings" className="inline-flex items-center gap-1.5 rounded-lg border border-[#dce8df] px-3 py-2 text-sm font-medium text-[#316a45] hover:bg-[#f4f9f4]">Manage batches <ArrowUpRight size={15} /></Link>
            </div>
          </div>

          {editing && (
            <form ref={formRef} onSubmit={save} className="mt-5 rounded-xl border border-[#d9e9dc] bg-[#f7fbf7] p-4 sm:p-5">
              <div className="mb-4">
                <h3 className="font-semibold text-[#214a30]">{editingBatch ? "Edit listing" : "Publish a batch"}</h3>
                <p className="mt-1 text-xs text-[#718277]">Only active, non-sample batches with positive stock can be listed.</p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="text-sm font-medium text-[#36503e]">
                  Batch
                  <select required disabled={Boolean(editingBatch)} value={form.batch_id} onChange={(e) => { const nextId = e.target.value; const chosen = availableBatches.find((b) => b.id === nextId); setForm({ ...form, batch_id: nextId, price_per_tray: chosen && !chosen.plants_per_tray ? "" : form.price_per_tray }); }} className={input}>
                    <option value="">Select an active in-stock batch</option>
                    {availableBatches.map((batch) => (
                      <option key={batch.id} value={batch.id}>{batch.crop} - {batch.variety} - {batch.section} ({batch.plant_count} plants)</option>
                    ))}
                  </select>
                  {!editingBatch && !availableBatches.length && <span className="mt-1 block text-xs font-normal text-[#78887d]">No unlisted active in-stock batches. Add one on the seedlings page.</span>}
                </label>
                <label className="text-sm font-medium text-[#36503e]">Price per plant (INR)<input required type="number" min="0.01" step="0.01" className={input} value={form.price_per_plant} onChange={(e) => setForm({ ...form, price_per_plant: e.target.value })} /></label>
                <label className="text-sm font-medium text-[#36503e]">Price per full tray (INR, optional)<input type="number" min="0.01" step="0.01" disabled={Boolean(formBatch && !formBatch.plants_per_tray)} className={input} value={form.price_per_tray} onChange={(e) => setForm({ ...form, price_per_tray: e.target.value })} /></label>
                <label className="text-sm font-medium text-[#36503e]">Minimum order (plants)<input required type="number" min="1" step="1" className={input} value={form.minimum_plants} onChange={(e) => setForm({ ...form, minimum_plants: e.target.value })} /></label>
                <label className="text-sm font-medium text-[#36503e] sm:col-span-2">Public contact details<input required maxLength={150} className={input} value={form.contact} onChange={(e) => setForm({ ...form, contact: e.target.value })} placeholder="Phone number or email for farmer enquiries" /></label>
                <label className="flex items-center gap-2 text-sm text-[#36503e]"><input type="checkbox" className="accent-[#145c36]" checked={form.published} onChange={(e) => setForm({ ...form, published: e.target.checked })} />Make listing visible to farmers</label>
              </div>
              <div className="mt-5 flex flex-wrap gap-2">
                <button disabled={saving || !availableBatches.length} className="rounded-lg bg-[#145c36] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{saving ? "Saving..." : "Save listing"}</button>
                <button type="button" onClick={() => setEditing(false)} className="rounded-lg border border-[#d4e2d6] bg-white px-4 py-2.5 text-sm font-medium text-[#4b6251]">Cancel</button>
              </div>
            </form>
          )}

          <ListingManager
            listings={mine}
            batches={batches}
            busy={saving}
            onEdit={edit}
            onBulk={bulk}
            onToggle={(l) => bulk(l.published ? "hide" : "publish", [l])}
            onDelete={(l) => bulk("remove", [l])}
          />
        </section>
      )}

      <section aria-labelledby="catalogue-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#6a9572]">Explore the nursery</p>
            <h2 id="catalogue-heading" className="mt-1 text-xl font-semibold text-[#1d3c29]">Seedling catalogue</h2>
            <p className="mt-1 text-sm text-[#7c8a80]">Filter by crop, category, district/state, price, rating, verification, and distance.</p>
          </div>
          <p aria-live="polite" className="text-sm text-[#7c8a80]">
            {loading ? "Loading listings..." : `${filtered.length} ${filtered.length === 1 ? "listing" : "listings"} found`}
          </p>
        </div>

        <div className="space-y-3 rounded-2xl border border-[#e2eae2] bg-white p-4 sm:p-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <label className="relative text-xs font-semibold text-[#596e5e] lg:col-span-2">
              Search seedlings or nurseries
              <Search size={16} className="pointer-events-none absolute left-3.5 top-[35px] text-[#8ca191]" />
              <input className={`${input} pl-10`} placeholder="Search crop, variety, nursery or location" value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
            <label className="text-xs font-semibold text-[#596e5e]">
              Crop
              <select className={input} value={crop} onChange={(e) => setCrop(e.target.value)}>
                <option value="all">All crops</option>
                {crops.map((value) => <option key={value}>{value}</option>)}
              </select>
            </label>
            <label className="text-xs font-semibold text-[#596e5e]">
              Category
              <select className={input} value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="all">All categories</option>
                {categories.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label className="text-xs font-semibold text-[#596e5e]">
              Sort by
              <select className={input} value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
                <option value="crop">Crop (A–Z)</option>
                <option value="price_asc">Price: Low to High</option>
                <option value="price_desc">Price: High to Low</option>
                <option value="rating">Highest Rated</option>
                <option value="newest">Newest</option>
                <option value="distance">Nearest first</option>
              </select>
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <label className="text-xs font-semibold text-[#596e5e]">
              State
              <select className={input} value={stateFilter} onChange={(e) => { setStateFilter(e.target.value); setDistrictFilter("all"); }}>
                <option value="all">All states</option>
                {states.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label className="text-xs font-semibold text-[#596e5e]">
              District
              <select className={input} value={districtFilter} onChange={(e) => setDistrictFilter(e.target.value)}>
                <option value="all">All districts</option>
                {districts.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label className="text-xs font-semibold text-[#596e5e]">
              Growth stage
              <select className={input} value={stage} onChange={(e) => setStage(e.target.value)}>
                <option value="all">All stages</option>
                <option value="ready">Ready</option>
                <option value="growing">Growing</option>
              </select>
            </label>
            <label className="text-xs font-semibold text-[#596e5e]">
              Min price (₹)
              <input type="number" min="0" step="0.01" className={input} placeholder="0" value={minPrice} onChange={(e) => setMinPrice(e.target.value)} />
            </label>
            <label className="text-xs font-semibold text-[#596e5e]">
              Max price (₹)
              <input type="number" min="0" step="0.01" className={input} placeholder="Any" value={maxPrice} onChange={(e) => setMaxPrice(e.target.value)} />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#edf2ed] pt-3 text-xs font-medium text-[#3b5543]">
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-1.5"><input type="checkbox" className="accent-[#145c36]" checked={inStockOnly} onChange={(e) => setInStockOnly(e.target.checked)} /> In-stock only</label>
              <label className="flex items-center gap-1.5"><input type="checkbox" className="accent-[#145c36]" checked={verifiedOnly} onChange={(e) => setVerifiedOnly(e.target.checked)} /> Verified nurseries only</label>
              <label className="flex items-center gap-1.5"><input type="checkbox" className="accent-[#145c36]" checked={deliveryOnly} onChange={(e) => setDeliveryOnly(e.target.checked)} /> Delivery available</label>
              <button type="button" onClick={useBrowserLocation} className="inline-flex items-center gap-1 rounded-lg border border-[#d4e2d6] px-2.5 py-1 text-[#0A5030] hover:bg-[#f4f9f4]">
                <LocateFixed size={13} /> {coords ? "Update GPS location" : "Sort by my distance"}
              </button>
            </div>
            <button type="button" onClick={clearFilters} className="text-[#145c36] underline">Reset filters</button>
          </div>
        </div>

        <div className="flex items-start gap-2.5 rounded-xl bg-[#f0f6ed] px-4 py-3 text-xs leading-5 text-[#607a62]">
          <Info size={16} className="mt-0.5 shrink-0" />
          <p>Live available plant counts come directly from active nursery batches. Sample and out-of-stock batches are never displayed publicly.</p>
        </div>

        {loading ? (
          <div role="status" className="rounded-2xl border border-[#e3ece3] bg-white p-10 text-center text-sm text-[#829187]">Loading nursery listings...</div>
        ) : catalogError && !items.length ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-white p-8 text-sm text-red-700">
            <span>Listings could not be loaded right now.</span>
            <button type="button" onClick={() => void catalogQuery.refetch()} className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-1.5 font-semibold text-red-800">
              <RefreshCw size={14} /> Try again
            </button>
          </div>
        ) : paginatedItems.length ? (
          <>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {paginatedItems.map((item) => (
                <MarketplaceCard
                  key={item.id}
                  item={item}
                  canRequest={!isOwner}
                  quantity={quantities[item.id] ?? 1}
                  unit={units[item.id] || "plant"}
                  onRequest={startOrder}
                  onFollow={isFarmer ? followItem : undefined}
                  onQuantity={(value) => setQuantities((current) => ({ ...current, [item.id]: value }))}
                  onUnit={(value) => setUnits((current) => ({ ...current, [item.id]: value }))}
                />
              ))}
            </div>
            {totalPages > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white px-4 py-3 text-sm">
                <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded-lg border px-3 py-1.5 font-medium text-[#145c36] disabled:opacity-40">Previous</button>
                <span className="text-xs text-[#64748B]">Page {page} of {totalPages} ({filtered.length} listings)</span>
                <button type="button" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="rounded-lg border px-3 py-1.5 font-medium text-[#145c36] disabled:opacity-40">Next</button>
              </div>
            )}
          </>
        ) : (
          <div className="rounded-2xl border border-dashed border-[#cfded1] bg-white px-6 py-12 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#edf6ec] text-[#608e69]"><Sprout size={25} /></div>
            <h3 className="mt-4 font-semibold text-[#294c33]">{items.length ? "No matching seedlings" : "No listings available yet"}</h3>
            <p className="mx-auto mt-1 max-w-sm text-sm leading-6 text-[#87948a]">{items.length ? "Try adjusting your price range, location, or crop filters." : "When nurseries publish active batches, they will appear here."}</p>
            {items.length > 0 && <button type="button" onClick={clearFilters} className="mt-4 text-sm font-semibold text-[#276b42] underline">Clear filters</button>}
          </div>
        )}
      </section>

      {isFarmer && (
        <section className="space-y-4 rounded-2xl border border-[#dce8df] bg-white p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-lg font-semibold text-[#1a3826]"><Bell size={18} className="text-[#0A5030]" /> Crop Wishlist &amp; Restock Alerts</h2>
              <p className="mt-1 text-sm text-[#64748B]">Get notified when nurseries publish new listings or restock a crop you follow.</p>
            </div>
          </div>
          <form onSubmit={submitWishlistForm} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
            <input className={input} placeholder="Crop (e.g. Tomato)" value={wishCrop} onChange={(e) => setWishCrop(e.target.value)} required maxLength={100} />
            <input className={input} placeholder="Variety (optional)" value={wishVariety} onChange={(e) => setWishVariety(e.target.value)} maxLength={100} />
            <button className="mt-1.5 rounded-xl bg-[#145c36] px-4 py-2.5 text-sm font-semibold text-white">Follow crop</button>
          </form>
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <h3 className="text-sm font-semibold text-[#1a3826]">Followed crops &amp; listings ({wishlist.length})</h3>
              {wishlist.length ? (
                <ul className="mt-2 space-y-2">
                  {wishlist.map((w) => (
                    <li key={w.id} className="flex items-center justify-between rounded-lg border border-[#e2eae2] bg-[#f7faf6] px-3 py-2 text-sm">
                      <span><strong>{w.crop}</strong>{w.variety ? ` · ${w.variety}` : ""}{w.listing_id ? " (Specific listing)" : ""}</span>
                      <button type="button" onClick={() => void removeWish(w.id)} aria-label="Unfollow" className="text-red-700 hover:text-red-900"><Trash2 size={14} /></button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-xs text-slate-500">Not following any crops yet.</p>
              )}
            </div>
            <div>
              <h3 className="text-sm font-semibold text-[#1a3826]">Recent restock &amp; publish alerts ({restockAlerts.filter((a) => !a.read).length} unread)</h3>
              {restockAlerts.length ? (
                <ul className="mt-2 space-y-2">
                  {restockAlerts.slice(0, 6).map((a) => (
                    <li key={a.id} className={`flex items-start justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${a.read ? "border-[#e2eae2] bg-white text-slate-600" : "border-[#b9dcc2] bg-[#f2f8f3] text-[#17251D]"}`}>
                      <div><p className="font-semibold">{a.title}</p><p>{a.body}</p></div>
                      {!a.read && <button type="button" onClick={() => void readRestockAlert(a.id)} className="shrink-0 text-[#0A5030] underline"><Check size={14} /></button>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-xs text-slate-500">No alerts yet.</p>
              )}
            </div>
          </div>
        </section>
      )}
      {isFarmer && payingOrder && (
        <DemoPaymentModal
          order={payingOrder}
          onClose={() => {
            const target = payingOrder;
            setPayingOrder(null);
            if (!target?._completed) {
              setNotice(`Request ${target.req_id || target.id.slice(0, 8)} is saved in My Requests. Use Pay now or Switch to pay at nursery any time.`);
            }
          }}
          onDownloadReceipt={(ord) => downloadReceipt(ord)}
          onCompleted={async (res) => {
            setPayingOrder((cur) => cur ? { ...cur, _completed: true } : cur);
            if (res?.payment_status === "paid" || res?.payment_option === "pay_at_nursery") {
              setNotice(res.payment_status === "paid" ? "Online payment completed." : "Switched to Pay at nursery.");
            }
            await invalidateDomainQueries(queryClient, [QUERY_KEYS.marketplaceOrders]);
            void refreshNotifications();
          }}
        />
      )}

      {successRequest && (
        <div role="dialog" aria-modal="true" aria-label="Request placed" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4">
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-[#b9dcc2] bg-white p-6 text-center shadow-2xl">
            <CheckCircle2 className="mx-auto h-12 w-12 text-[#0A5030]" />
            <div>
              <h2 className="text-lg font-bold text-[#0A5030]">Request placed</h2>
              <p className="mt-1 text-xs text-[#4d6853]">{successRequest.crop} ({successRequest.quantity} {successRequest.unit === "tray" ? "trays" : "plants"}) · {new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(successRequest.subtotal || 0)}</p>
            </div>
            <div className="space-y-1.5 rounded-xl border bg-[#f7faf6] p-3.5 text-left text-xs">
              <div className="flex items-center justify-between gap-2">
                <span><strong>ReqId:</strong> <span className="font-mono font-semibold text-[#0A5030]">{successRequest.req_id || successRequest.id.slice(0, 8)}</span></span>
                <button type="button" onClick={() => void copyReqIdText(successRequest.req_id || successRequest.id)} className="inline-flex items-center gap-1 rounded border bg-white px-2 py-0.5 text-[11px] font-medium text-[#0A5030]">
                  {copiedReqId ? <><Check size={11} /> Copied</> : <><Copy size={11} /> Copy</>}
                </button>
              </div>
              <p><strong>Nursery:</strong> {successRequest.nursery_name || "Registered Nursery"}</p>
              <p><strong>Payment:</strong> Pay at nursery · {(PAYMENT_STATUS_META[successRequest.payment_status] || {}).label || "Pay at nursery"}</p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <button type="button" onClick={() => void downloadReceipt(successRequest)} className="inline-flex items-center gap-1.5 rounded-xl bg-[#0A5030] px-4 py-2 text-xs font-semibold text-white">
                <FileDown size={14} /> Download Receipt
              </button>
              <Link href="/orders" onClick={() => setSuccessRequest(null)} className="inline-flex items-center rounded-xl border px-4 py-2 text-xs font-semibold text-[#17251D]">
                View My Requests
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
