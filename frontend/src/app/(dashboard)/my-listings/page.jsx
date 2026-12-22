"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Plus, Store } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { ListingManager } from "@/features/nursery/listing-manager";
import { isEligibleListingBatch, validateListingForm } from "@/features/nursery/listing-validation";
import { useAuth } from "@/features/auth/auth-context";
import { apiClient } from "@/lib/api-client";
import { QUERY_KEYS, invalidateDomainQueries } from "@/lib/query-client";

const input = "mt-1.5 w-full rounded-xl border border-[#dce6dd] bg-white px-3 py-2.5 text-sm text-[#253b2d] outline-none focus:border-[#238356] focus:ring-2 focus:ring-[#d4eddd] disabled:bg-slate-100";
const emptyForm = { batch_id: "", price_per_plant: "", price_per_tray: "", minimum_plants: "1", contact: "", published: true };

export default function MyListingsPage() {
  const queryClient = useQueryClient();
  const { isAuthenticated, isLoading: authLoading, role, user } = useAuth();
  const isOwner = isAuthenticated && role === "nursery";
  const formRef = useRef(null);

  const [editing, setEditing] = useState(false);
  const [editingBatch, setEditingBatch] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState(emptyForm);

  const listingsQuery = useQuery({
    queryKey: QUERY_KEYS.myListings,
    queryFn: () => apiClient.listMyListings(),
    enabled: isOwner,
  });
  const batchesQuery = useQuery({
    queryKey: QUERY_KEYS.nurseryBatches,
    queryFn: () => apiClient.listNurseryBatches(),
    enabled: isOwner,
  });
  const shedsQuery = useQuery({
    queryKey: QUERY_KEYS.nurserySheds,
    queryFn: () => apiClient.listNurserySheds(),
    enabled: isOwner,
  });

  const listings = useMemo(() => listingsQuery.data || [], [listingsQuery.data]);
  const batches = useMemo(() => batchesQuery.data || [], [batchesQuery.data]);
  const sheds = useMemo(() => shedsQuery.data || [], [shedsQuery.data]);
  const eligibleBatches = useMemo(
    () => batches.filter((b) => isEligibleListingBatch(b, listings, editingBatch)),
    [batches, listings, editingBatch]
  );
  const selectedBatch = batches.find((b) => b.id === form.batch_id);

  function startEdit(listing) {
    setError("");
    setNotice("");
    setEditingBatch(listing?.batch_id || null);
    setForm(
      listing
        ? {
            batch_id: listing.batch_id,
            price_per_plant: String(listing.price_per_plant),
            price_per_tray: listing.price_per_tray == null ? "" : String(listing.price_per_tray),
            minimum_plants: String(listing.minimum_plants),
            contact: listing.contact || "",
            published: Boolean(listing.published),
          }
        : { ...emptyForm, contact: user?.nursery_details?.phone_number || user?.phone_number || "" }
    );
    setEditing(true);
    requestAnimationFrame(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  async function save(e) {
    e.preventDefault();
    const validationMsg = validateListingForm(form, selectedBatch);
    if (validationMsg) {
      setError(validationMsg);
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await apiClient.saveMarketplaceListing({
        batch_id: form.batch_id,
        price_per_plant: Number(form.price_per_plant),
        price_per_tray: form.price_per_tray ? Number(form.price_per_tray) : null,
        minimum_plants: Number(form.minimum_plants),
        contact: form.contact.trim(),
        published: Boolean(form.published),
      });
      await invalidateDomainQueries(queryClient, [
        QUERY_KEYS.myListings,
        QUERY_KEYS.marketplaceListings,
        QUERY_KEYS.publicNurseries,
      ]);
      setEditing(false);
      setEditingBatch(null);
      setNotice("Listing saved.");
    } catch (err) {
      setError(err?.message || "Could not save listing.");
    } finally {
      setSaving(false);
    }
  }

  async function bulkAction(action, targets) {
    setSaving(true);
    setError("");
    setNotice("");
    const succeeded = [];
    const failures = [];
    for (const item of targets) {
      try {
        if (action === "remove") await apiClient.deleteMarketplaceListing(item.batch_id);
        else await apiClient.setMarketplaceVisibility(item.batch_id, action === "publish");
        succeeded.push(item.batch_id);
      } catch (err) {
        failures.push(`${item.crop || item.batch_id.slice(0, 8)}: ${err?.message || "Failed"}`);
      }
    }
    if (succeeded.length) {
      await invalidateDomainQueries(queryClient, [
        QUERY_KEYS.myListings,
        QUERY_KEYS.marketplaceListings,
        QUERY_KEYS.publicNurseries,
      ]);
      if (succeeded.includes(editingBatch)) {
        setEditing(false);
        setEditingBatch(null);
      }
      setNotice(`${succeeded.length} listing${succeeded.length === 1 ? "" : "s"} ${action === "remove" ? "deleted" : action === "hide" ? "unpublished" : "published"}.`);
    }
    if (failures.length) setError(failures.join(" "));
    setSaving(false);
    return succeeded;
  }

  async function togglePublish(listing) {
    await bulkAction(listing.published ? "hide" : "publish", [listing]);
  }

  async function removeListing(listing) {
    await bulkAction("remove", [listing]);
  }

  if (authLoading) return <p className="text-sm text-[#64748B]">Loading account...</p>;
  if (!isAuthenticated || role !== "nursery") {
    return (
      <div className="rounded-xl border bg-white p-6">
        <h1 className="text-xl font-bold text-[#17251D]">Nursery owner sign-in required</h1>
        <p className="mt-2 text-sm text-[#64748B]">Sign in as a nursery owner to manage your marketplace listings.</p>
        <Link href="/login" className="mt-4 inline-block text-sm font-semibold text-[#0A5030] underline">Sign in →</Link>
      </div>
    );
  }

  const loading = listingsQuery.isLoading || batchesQuery.isLoading;
  const loadError = listingsQuery.error || batchesQuery.error;
  const publishedCount = listings.filter((l) => l.computed_status === "published").length;
  const outOfStockCount = listings.filter((l) => l.computed_status === "out_of_stock").length;
  const openOrdersTotal = listings.reduce((sum, l) => sum + Number(l.open_orders || 0), 0);

  return (
    <div className="space-y-6 pb-8">
      <PageHeader
        title="My Listings"
        description="Publish active seedling batches, adjust prices and minimums, and monitor farmer order activity."
        breadcrumbs={[{ label: "Nursery", href: "/nursery" }, { label: "My Listings" }]}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href="/marketplace" className="inline-flex items-center gap-1.5 rounded-xl border border-[#dce8df] bg-white px-4 py-2.5 text-sm font-medium text-[#0A5030]">
              Public catalog <ArrowUpRight size={15} />
            </Link>
            <button
              type="button"
              onClick={() => startEdit(null)}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0A5030] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
            >
              <Plus size={16} /> Create listing
            </button>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border bg-white p-4">
          <p className="text-xs text-[#64748B]">Total listings</p>
          <p className="mt-2 text-2xl font-semibold text-[#17251D]">{loading ? "—" : listings.length}</p>
        </div>
        <div className="rounded-xl border bg-white p-4">
          <p className="text-xs text-[#64748B]">Published live</p>
          <p className="mt-2 text-2xl font-semibold text-[#0A5030]">{loading ? "—" : publishedCount}</p>
        </div>
        <div className="rounded-xl border bg-white p-4">
          <p className="text-xs text-[#64748B]">Out of stock</p>
          <p className="mt-2 text-2xl font-semibold text-amber-700">{loading ? "—" : outOfStockCount}</p>
        </div>
        <div className="rounded-xl border bg-white p-4">
          <p className="text-xs text-[#64748B]">Open farmer orders</p>
          <p className="mt-2 text-2xl font-semibold text-[#17251D]">{loading ? "—" : openOrdersTotal}</p>
        </div>
      </div>

      {(error || loadError) && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {error || loadError?.message || "Failed to load listings."}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-800">
          {notice}
        </div>
      )}

      {editing && (
        <form ref={formRef} onSubmit={save} className="space-y-4 rounded-2xl border border-[#d9e9dc] bg-[#f7fbf7] p-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="font-semibold text-[#17251D]">{editingBatch ? "Edit listing" : "Create a marketplace listing"}</h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Only active, non-sample batches with stock &gt; 0 are eligible.
              </p>
            </div>
            <button type="button" onClick={() => { setEditing(false); setEditingBatch(null); }} className="text-sm text-[#0A5030] underline">
              Cancel
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-medium text-[#36503e]">
              Eligible batch
              <select
                required
                disabled={Boolean(editingBatch)}
                value={form.batch_id}
                onChange={(e) => {
                  const nextId = e.target.value;
                  const chosen = eligibleBatches.find((b) => b.id === nextId);
                  setForm({
                    ...form,
                    batch_id: nextId,
                    price_per_tray: chosen && !chosen.plants_per_tray ? "" : form.price_per_tray,
                  });
                }}
                className={input}
              >
                <option value="">Select an active in-stock batch</option>
                {eligibleBatches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.crop} · {b.variety} · {Number(b.plant_count).toLocaleString("en-IN")} plants ({b.section})
                  </option>
                ))}
              </select>
              {!editingBatch && !eligibleBatches.length && (
                <span className="mt-1 block text-xs font-normal text-[#78887d]">
                  No unlisted active batches with available plants. <Link href="/seedlings" className="underline text-[#0A5030]">Manage batches</Link>.
                </span>
              )}
              {selectedBatch && (
                <span className="mt-1 block text-xs font-normal text-[#0A5030]">
                  Available: {Number(selectedBatch.plant_count || 0).toLocaleString("en-IN")} plants
                  {selectedBatch.plants_per_tray ? ` · ${selectedBatch.plants_per_tray} plants/tray` : " · Tray count not set"}
                </span>
              )}
            </label>

            <label className="text-sm font-medium text-[#36503e]">
              Price per plant (INR)
              <input
                required
                type="number"
                min="0.01"
                step="0.01"
                className={input}
                value={form.price_per_plant}
                onChange={(e) => setForm({ ...form, price_per_plant: e.target.value })}
              />
            </label>

            <label className="text-sm font-medium text-[#36503e]">
              Price per full tray (INR, optional)
              <input
                type="number"
                min="0.01"
                step="0.01"
                disabled={Boolean(selectedBatch && !selectedBatch.plants_per_tray)}
                className={input}
                value={form.price_per_tray}
                onChange={(e) => setForm({ ...form, price_per_tray: e.target.value })}
              />
            </label>

            <label className="text-sm font-medium text-[#36503e]">
              Minimum order (plants)
              <input
                required
                type="number"
                min="1"
                step="1"
                max={selectedBatch?.plant_count || undefined}
                className={input}
                value={form.minimum_plants}
                onChange={(e) => setForm({ ...form, minimum_plants: e.target.value })}
              />
            </label>

            <label className="text-sm font-medium text-[#36503e] sm:col-span-2">
              Public contact details
              <input
                required
                maxLength={150}
                className={input}
                value={form.contact}
                onChange={(e) => setForm({ ...form, contact: e.target.value })}
                placeholder="Phone number or enquiry contact"
              />
            </label>

            <label className="flex items-center gap-2 text-sm text-[#36503e]">
              <input
                type="checkbox"
                className="accent-[#0A5030]"
                checked={form.published}
                onChange={(e) => setForm({ ...form, published: e.target.checked })}
              />
              Publish in public farmer catalog immediately
            </label>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={saving || (!editingBatch && !eligibleBatches.length)}
              className="rounded-xl bg-[#0A5030] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save listing"}
            </button>
          </div>
        </form>
      )}

      <section className="rounded-2xl border border-[#dce8df] bg-white p-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#edf6ec] text-[#0A5030]">
            <Store size={20} />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-[#17251D]">All nursery listings</h2>
            <p className="text-xs text-[#64748B]">
              Zero-stock batches automatically switch to &ldquo;Out of stock&rdquo; and leave the public catalog until restocked.
            </p>
          </div>
        </div>
        {loading ? (
          <p className="mt-4 text-sm text-[#64748B]">Loading your listings...</p>
        ) : (
          <ListingManager
            listings={listings}
            batches={batches}
            sheds={sheds}
            busy={saving}
            onEdit={startEdit}
            onBulk={bulkAction}
            onToggle={togglePublish}
            onDelete={removeListing}
          />
        )}
      </section>
    </div>
  );
}
