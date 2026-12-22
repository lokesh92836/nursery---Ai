"use client";

import { useMemo, useState } from "react";
import { Star } from "lucide-react";
import { getListingStatusLabel } from "@/features/nursery/listing-validation";

const badgeTone = {
  Published: "bg-[#d8edda] text-[#1f5f35]",
  Hidden: "bg-slate-100 text-slate-700",
  "Out of stock": "bg-amber-100 text-amber-800",
  "Batch closed": "bg-rose-100 text-rose-800",
};

export function ListingManager({ listings, batches, sheds = [], busy, onEdit, onBulk, onToggle, onDelete }) {
  const [selected, setSelected] = useState([]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const shedMap = useMemo(() => new Map((sheds || []).map((s) => [s.id, s.name])), [sheds]);

  const displayed = useMemo(() => listings.filter((listing) => {
    const batch = batches.find((item) => item.id === listing.batch_id);
    const label = getListingStatusLabel(listing, batch);
    const crop = listing.crop || batch?.crop || "";
    const variety = listing.variety || batch?.variety || "";
    const section = listing.section || batch?.section || "";
    const space = listing.space || shedMap.get(batch?.shed_id) || "";
    const text = `${crop} ${variety} ${section} ${space} ${listing.batch_id}`.toLowerCase();
    const matchesStatus = status === "all"
      || (status === "published" && label === "Published")
      || (status === "hidden" && label === "Hidden")
      || (status === "out_of_stock" && label === "Out of stock")
      || (status === "closed" && label === "Batch closed");
    return matchesStatus && text.includes(search.trim().toLowerCase());
  }), [listings, batches, shedMap, search, status]);

  const activeIds = selected.filter((id) => listings.some((item) => item.batch_id === id));
  const allVisible = displayed.length > 0 && displayed.every((item) => activeIds.includes(item.batch_id));

  async function run(action) {
    const targets = listings.filter((item) => activeIds.includes(item.batch_id));
    if (action === "remove" && !window.confirm(`Delete ${targets.length} selected listing${targets.length === 1 ? "" : "s"}? Your nursery batches will remain unchanged.`)) return;
    const succeeded = await onBulk(action, targets);
    setSelected((current) => current.filter((id) => !succeeded.includes(id)));
  }

  if (!listings.length) {
    return (
      <div className="mt-5 rounded-xl border border-dashed border-[#d7e6d9] bg-[#f9fcf9] px-4 py-6 text-center">
        <p className="text-sm font-medium text-[#526b57]">No listings yet</p>
        <p className="mt-1 text-xs text-[#849487]">Publish an active in-stock batch to share it with farmers.</p>
      </div>
    );
  }

  return (
    <div className="mt-5 space-y-3 border-t border-[#edf2ed] pt-5">
      <div className="flex flex-wrap gap-2">
        <input
          className="min-w-0 flex-1 rounded-xl border border-[#dce6dd] px-3 py-2.5 text-sm outline-none focus:border-[#238356] focus:ring-2 focus:ring-[#d4eddd]"
          aria-label="Search your listings"
          placeholder="Search crop, variety, space, or batch"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="rounded-xl border border-[#dce6dd] bg-white px-3 py-2.5 text-sm text-[#405748]"
          aria-label="Filter your listings by status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="all">All statuses</option>
          <option value="published">Published</option>
          <option value="hidden">Hidden</option>
          <option value="out_of_stock">Out of stock</option>
          <option value="closed">Batch closed</option>
        </select>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-[#e3ece3] bg-[#f7faf6] p-3.5 text-sm text-[#536a59]">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            disabled={busy || !displayed.length}
            checked={allVisible}
            onChange={(e) => setSelected((current) => e.target.checked
              ? [...new Set([...current, ...displayed.map((item) => item.batch_id)])]
              : current.filter((id) => !displayed.some((item) => item.batch_id === id)))}
          />
          Select all visible
        </label>
        <span>{activeIds.length} selected</span>
        <button
          type="button"
          disabled={busy || activeIds.length !== 1 || !batches.some((item) => item.id === activeIds[0] && item.status === "active" && !item.is_sample && Number(item.plant_count || 0) > 0)}
          onClick={() => onEdit(listings.find((item) => item.batch_id === activeIds[0]))}
          className="rounded-md font-medium text-[#286841] underline decoration-[#a8c7ac] underline-offset-4 hover:text-[#174e2e] disabled:opacity-40"
        >
          Edit selected
        </button>
        <button
          type="button"
          disabled={busy || !activeIds.length}
          onClick={() => void run("publish")}
          className="rounded-md font-medium text-[#286841] underline decoration-[#a8c7ac] underline-offset-4 hover:text-[#174e2e] disabled:opacity-40"
        >
          Publish selected
        </button>
        <button
          type="button"
          disabled={busy || !activeIds.length}
          onClick={() => void run("hide")}
          className="rounded-md font-medium text-[#286841] underline decoration-[#a8c7ac] underline-offset-4 hover:text-[#174e2e] disabled:opacity-40"
        >
          Hide selected
        </button>
        <button
          type="button"
          disabled={busy || !activeIds.length}
          onClick={() => void run("remove")}
          className="font-medium text-red-700 underline decoration-red-200 underline-offset-4 disabled:opacity-40"
        >
          Delete selected
        </button>
      </div>

      {displayed.length ? (
        <div className="grid gap-3 md:grid-cols-2">
          {displayed.map((listing) => {
            const batch = batches.find((item) => item.id === listing.batch_id);
            const label = getListingStatusLabel(listing, batch);
            const crop = listing.crop || batch?.crop || `Batch ${listing.batch_id.slice(0, 8)}`;
            const variety = listing.variety || batch?.variety || "";
            const space = listing.space || shedMap.get(batch?.shed_id) || "Nursery space";
            const section = listing.section || batch?.section || "—";
            const plantCount = Number(listing.plant_count ?? batch?.plant_count ?? 0);
            const isEditable = Boolean(batch && batch.status === "active" && !batch.is_sample && plantCount > 0);
            const canPublish = Boolean(isEditable || (!listing.published && label !== "Batch closed" && plantCount > 0));
            return (
              <article key={listing.id} className="flex flex-col justify-between rounded-xl border border-[#e2ebe2] bg-white p-4 text-sm transition hover:border-[#bed7c2]">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <label className="flex items-start gap-2.5">
                      <input
                        className="mt-1"
                        type="checkbox"
                        disabled={busy}
                        checked={activeIds.includes(listing.batch_id)}
                        onChange={(e) => setSelected((current) => e.target.checked
                          ? [...current, listing.batch_id]
                          : current.filter((id) => id !== listing.batch_id))}
                      />
                      <div>
                        <h3 className="font-semibold text-[#17251D]">
                          {crop}{variety ? ` · ${variety}` : ""}
                        </h3>
                        <p className="mt-0.5 text-xs text-[#64748B]">
                          {space} / {section} · Batch {listing.batch_id.slice(0, 8)}
                        </p>
                      </div>
                    </label>
                    <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${badgeTone[label] || "bg-slate-100 text-slate-700"}`}>
                      {label}
                    </span>
                  </div>

                  <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 rounded-lg bg-[#f7faf6] p-3 text-xs sm:grid-cols-3">
                    <div>
                      <dt className="text-[#64748B]">Available stock</dt>
                      <dd className="font-semibold text-[#17251D]">{plantCount.toLocaleString("en-IN")} plants</dd>
                    </div>
                    <div>
                      <dt className="text-[#64748B]">Price / plant</dt>
                      <dd className="font-semibold text-[#0A5030]">₹{Number(listing.price_per_plant || 0).toFixed(2)}</dd>
                    </div>
                    <div>
                      <dt className="text-[#64748B]">Price / tray</dt>
                      <dd className="font-semibold text-[#17251D]">
                        {listing.price_per_tray != null ? `₹${Number(listing.price_per_tray).toFixed(2)}` : "Not set"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#64748B]">Min order</dt>
                      <dd className="font-medium text-[#17251D]">{listing.minimum_plants} plants</dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-[#64748B]">Public contact</dt>
                      <dd className="truncate font-medium text-[#17251D]">{listing.contact}</dd>
                    </div>
                  </dl>

                  <div className="mt-2.5 flex flex-wrap items-center gap-3 text-xs text-[#64748B]">
                    <span>Open orders: <strong className="text-[#17251D]">{listing.open_orders ?? 0}</strong></span>
                    <span>Delivered: <strong className="text-[#17251D]">{listing.delivered_orders ?? 0}</strong></span>
                    <span className="inline-flex items-center gap-1">
                      <Star size={12} className={listing.average_rating != null ? "fill-amber-400 text-amber-500" : "text-slate-300"} />
                      {listing.average_rating != null ? `${listing.average_rating} (${listing.review_count || 0})` : "No reviews yet"}
                    </span>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-[#edf2ed] pt-3 text-xs font-semibold">
                  <button
                    type="button"
                    disabled={busy || !isEditable}
                    onClick={() => onEdit(listing)}
                    className="text-[#0A5030] underline underline-offset-4 disabled:opacity-40"
                  >
                    Edit price &amp; details
                  </button>
                  {onToggle && (
                    <button
                      type="button"
                      disabled={busy || (!listing.published && !canPublish)}
                      onClick={() => void onToggle(listing)}
                      className="text-[#286841] underline underline-offset-4 disabled:opacity-40"
                    >
                      {listing.published ? "Unpublish" : "Publish"}
                    </button>
                  )}
                  {onDelete && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm(`Delete listing for ${crop}${variety ? ` (${variety})` : ""}? The nursery batch will remain unchanged.`)) {
                          void onDelete(listing);
                        }
                      }}
                      className="ml-auto text-red-700 underline underline-offset-4 disabled:opacity-40"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <p className="text-sm text-slate-500">No listings match these filters.</p>
      )}
    </div>
  );
}
