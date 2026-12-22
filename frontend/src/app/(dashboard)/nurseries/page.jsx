"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, Building2, ChevronDown, Leaf, MapPin, RefreshCw, Search, Sprout, X } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { formatNumber } from "@/lib/utils";
import { apiClient } from "@/lib/api-client";

const input = "h-11 w-full rounded-lg border border-[#CBD5CE] bg-white px-3 text-sm text-[#17251D] outline-none focus:border-[#0A5030] focus:ring-2 focus:ring-[#0A5030]/15";
const secondary = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-[#CBD5CE] bg-white px-3 py-2 text-sm font-medium text-[#0A5030] hover:bg-[#F7F9F7]";

export default function PublicNurseriesPage() {
  const [query, setQuery] = useState("");
  const [location, setLocation] = useState("all");
  const [category, setCategory] = useState("all");
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [deliveryOnly, setDeliveryOnly] = useState(false);
  const [sortBy, setSortBy] = useState("name");
  const [openId, setOpenId] = useState(null);
  const [nurseries, setNurseries] = useState([]);
  const [directoryStatus, setDirectoryStatus] = useState("loading");
  const [directoryAttempt, setDirectoryAttempt] = useState(0);
  const [listings, setListings] = useState([]);
  const [catalogueStatus, setCatalogueStatus] = useState("loading");
  const [catalogueAttempt, setCatalogueAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setDirectoryStatus("loading");
    apiClient.listPublicNurseries()
      .then(items => { if (active) { setNurseries(items); setDirectoryStatus("ready"); } })
      .catch(() => { if (active) setDirectoryStatus("error"); });
    return () => { active = false; };
  }, [directoryAttempt]);

  useEffect(() => {
    let active = true;
    setCatalogueStatus("loading");
    apiClient.listMarketplace()
      .then(items => { if (active) { setListings(items); setCatalogueStatus("ready"); } })
      .catch(() => { if (active) setCatalogueStatus("error"); });
    return () => { active = false; };
  }, [catalogueAttempt]);

  const locations = useMemo(() => [...new Set(nurseries.map(item => item.state).filter(Boolean))].sort(), [nurseries]);
  const categories = useMemo(() => [...new Set(nurseries.flatMap(item => item.categories || []).filter(Boolean))].sort(), [nurseries]);
  const filteredNurseries = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    const list = nurseries.filter(nursery => {
      if (location !== "all" && nursery.state !== location) return false;
      if (category !== "all" && !(nursery.categories || []).includes(category)) return false;
      if (verifiedOnly && !nursery.verified) return false;
      if (deliveryOnly && !nursery.delivery_available) return false;
      return !term || `${nursery.name} ${nursery.location} ${nursery.district || ""} ${nursery.facilities} ${nursery.specialties} ${(nursery.categories || []).join(" ")}`.toLocaleLowerCase().includes(term);
    });
    if (sortBy === "rating") return [...list].sort((a, b) => Number(b.average_rating || 0) - Number(a.average_rating || 0));
    if (sortBy === "plants") return [...list].sort((a, b) => Number(b.listed_plant_count || 0) - Number(a.listed_plant_count || 0));
    return [...list].sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
  }, [nurseries, query, location, category, verifiedOnly, deliveryOnly, sortBy]);
  const clearFilters = () => { setQuery(""); setLocation("all"); setCategory("all"); setVerifiedOnly(false); setDeliveryOnly(false); setSortBy("name"); };

  return <div className="space-y-6 pb-8">
      <PageHeader title="Find Nurseries" description="Find registered nurseries with active, published seedling listings." breadcrumbs={[{ label: "Home", href: "/" }, { label: "Nurseries" }]}/>

      <section className="space-y-4 rounded-xl border border-[#E2E8E3] bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold text-[#17251D]">Search nurseries</h2>
            <p className="mt-1 text-sm text-[#64748B]">Search real nursery profiles by name, location, crop specialties or facilities.</p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#DCEEE3] bg-[#F2F8F3] px-3 py-1.5 text-xs font-medium text-[#0A5030]"><Leaf size={14}/>Registered nurseries</span>
        </div>
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
          <label className="relative block lg:col-span-2">
            <span className="sr-only">Search nursery, place or facility</span>
            <Search size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748B]" aria-hidden="true"/>
            <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search nursery, district, state or facility" className={`${input} pl-10 pr-10`}/>
            {query && <button type="button" aria-label="Clear nursery search" onClick={() => setQuery("")} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-slate-500 hover:bg-[#F2F8F3] hover:text-[#0A5030]"><X size={15}/></button>}
          </label>
          <label className="relative block">
            <span className="sr-only">Filter by location</span>
            <MapPin size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748B]" aria-hidden="true"/>
            <select value={location} onChange={event => setLocation(event.target.value)} className={`${input} appearance-none pl-10 pr-9`}>
              <option value="all">All states</option>
              {locations.map(state => <option key={state} value={state}>{state}</option>)}
            </select>
            <ChevronDown size={16} className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[#64748B]" aria-hidden="true"/>
          </label>
          <label className="relative block">
            <span className="sr-only">Filter by category</span>
            <select value={category} onChange={event => setCategory(event.target.value)} className={`${input} appearance-none pr-9`}>
              <option value="all">All categories</option>
              {categories.map(cat => <option key={cat} value={cat}>{cat}</option>)}
            </select>
            <ChevronDown size={16} className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[#64748B]" aria-hidden="true"/>
          </label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-medium text-[#3b5543]">
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-1.5"><input type="checkbox" className="accent-[#0A5030]" checked={verifiedOnly} onChange={e => setVerifiedOnly(e.target.checked)}/> Verified nurseries only</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" className="accent-[#0A5030]" checked={deliveryOnly} onChange={e => setDeliveryOnly(e.target.checked)}/> Delivery available</label>
          </div>
          <label className="flex items-center gap-2">
            <span>Sort:</span>
            <select value={sortBy} onChange={e => setSortBy(e.target.value)} className="rounded-lg border border-[#CBD5CE] bg-white px-2.5 py-1.5 text-xs">
              <option value="name">Name (A–Z)</option>
              <option value="rating">Highest Rated</option>
              <option value="plants">Most Available Plants</option>
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8E3] pt-3">
          <p aria-live="polite" className="text-sm text-[#64748B]"><strong className="font-semibold text-[#17251D]">{directoryStatus === "ready" ? filteredNurseries.length : "—"}</strong> {filteredNurseries.length === 1 ? "nursery" : "nurseries"} found</p>
          {(query || location !== "all" || category !== "all" || verifiedOnly || deliveryOnly) && <button type="button" onClick={clearFilters} className="text-sm font-medium text-[#0A5030] underline">Clear filters</button>}
        </div>
        <p className="rounded-lg border border-[#E2E8E3] bg-[#F7F9F7] px-3 py-2.5 text-xs leading-5 text-[#64748B]">Nursery details come from registered profiles. Nurseries appear here only while they have active, published listings; available plant counts can change and should be confirmed with the nursery.</p>
      </section>

      {directoryStatus === "loading" ? <p role="status" className="rounded-xl border bg-white p-5 text-sm text-[#64748B]">Loading registered nurseries...</p> : directoryStatus === "error" ? <section role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white p-5 text-sm text-[#64748B]"><span>The nursery directory is unavailable right now.</span><button type="button" onClick={() => setDirectoryAttempt(value => value + 1)} className={secondary}><RefreshCw size={14}/>Try again</button></section> : filteredNurseries.length ? <section aria-label="Registered nursery profiles" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {filteredNurseries.map(nursery => {
          const expanded = openId === nursery.id;
          return <article key={nursery.id} className="flex min-w-0 flex-col rounded-xl border border-[#E2E8E3] bg-white p-4 transition hover:border-[#B8D0BA] sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#E8F3EA] text-[#0A5030]"><Building2 size={19}/></span>
              <span className="rounded-full border border-[#DCEEE3] bg-[#F2F8F3] px-2.5 py-1 text-[11px] font-medium text-[#0A5030]">{nursery.verified ? "Verified nursery" : "Live listings"}</span>
            </div>
            <h3 className="mt-4 text-base font-semibold leading-snug text-[#17251D]">{nursery.name}</h3>
            {nursery.average_rating != null && <p className="mt-1 text-xs font-semibold text-amber-700">★ {nursery.average_rating} ({nursery.review_count} reviews)</p>}
            <p className="mt-1 flex items-start gap-1.5 text-sm text-[#64748B]"><MapPin size={15} className="mt-0.5 shrink-0"/>{nursery.location}</p>
            <div className="mt-4 flex items-start gap-2.5 border-t border-[#E2E8E3] pt-3">
              <Sprout size={16} className="mt-0.5 shrink-0 text-[#0A5030]"/>
              <div><p className="text-xs text-[#64748B]">Facilities</p><p className="mt-0.5 text-sm font-medium text-[#17251D]">{nursery.facilities || "Not provided"}</p></div>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 rounded-lg bg-[#F7F9F7] p-3">
              <div><p className="text-xs text-[#64748B]">Reported capacity</p><p className="mt-1 font-semibold text-[#0A5030]">{nursery.production_capacity == null ? "—" : `${formatNumber(nursery.production_capacity)} / ${nursery.capacity_period || "period"}`}</p></div>
              <div><p className="text-xs text-[#64748B]">Published plants</p><p className="mt-1 font-semibold text-[#0A5030]">{formatNumber(nursery.listed_plant_count)}</p></div>
            </div>
            {expanded && <div className="mt-3 grid grid-cols-2 gap-3 rounded-lg border border-[#E2E8E3] p-3 text-sm">
              <div><p className="text-xs text-[#64748B]">Nursery type</p><p className="mt-1 font-medium capitalize">{nursery.nursery_type || "Not provided"}</p></div>
              <div><p className="text-xs text-[#64748B]">Years operating</p><p className="mt-1 font-medium">{nursery.years_in_operation ?? "Not provided"}</p></div>
              <div className="col-span-2"><p className="text-xs text-[#64748B]">Categories</p><p className="mt-1 font-medium">{(nursery.categories || []).join(", ") || "Not provided"}</p></div>
              <div className="col-span-2"><p className="text-xs text-[#64748B]">Specialties</p><p className="mt-1 font-medium">{nursery.specialties || "Not provided"}</p></div>
              <div className="col-span-2"><p className="text-xs text-[#64748B]">Published listings</p><p className="mt-1 font-medium">{nursery.listing_count}</p></div>
              <p className="col-span-2 text-xs text-[#64748B]">{nursery.delivery_available ? "Delivery availability is reported by the nursery; confirm details directly." : "Contact the nursery through its published seedling listing for fulfilment details."}</p>
            </div>}
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" aria-expanded={expanded} aria-controls={`details-${nursery.id}`} onClick={() => setOpenId(expanded ? null : nursery.id)} className={`${secondary} flex-1 justify-between`}>
                {expanded ? "Hide details" : "View details"}<ChevronDown size={16} className={`transition-transform ${expanded ? "rotate-180" : ""}`}/>
              </button>
              <Link href={`/nurseries/${encodeURIComponent(nursery.id)}`} className={secondary}>Public QR profile</Link>
            </div>
          </article>;
        })}
      </section> : <section className="rounded-xl border border-dashed border-[#CBD5CE] bg-white px-6 py-10 text-center">
        <Search size={22} className="mx-auto text-[#64748B]"/>
        <h2 className="mt-3 font-semibold">{nurseries.length ? "No nurseries found" : "No live nursery listings yet"}</h2>
        <p className="mt-1 text-sm text-[#64748B]">{nurseries.length ? "Try another name, specialty or location." : "Registered nurseries will appear after publishing an active seedling listing."}</p>
        {(query || location !== "all") && <button type="button" onClick={clearFilters} className="mt-3 text-sm font-medium text-[#0A5030] underline">Clear filters</button>}
      </section>}

      <section className="space-y-4 rounded-xl border border-[#E2E8E3] bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><h2 className="font-semibold text-[#17251D]">Published seedling listings</h2><p className="mt-1 text-sm text-[#64748B]">Live inventory from active nursery batches.</p></div>
          <Link href="/marketplace" className={secondary}>Browse marketplace <ArrowRight size={15}/></Link>
        </div>
        {catalogueStatus === "loading" ? <p role="status" className="rounded-lg border bg-[#F7F9F7] p-4 text-sm text-[#64748B]">Loading seedling listings...</p> : catalogueStatus === "error" ? <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-[#F7F9F7] p-4 text-sm text-[#64748B]"><span>Marketplace listings are unavailable right now.</span><button type="button" onClick={() => setCatalogueAttempt(value => value + 1)} className={secondary}><RefreshCw size={14}/>Try again</button></div> : listings.length ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {listings.slice(0, 3).map(item => <article key={item.id} className="rounded-lg border border-[#E2E8E3] bg-[#F7F9F7] p-4">
            <div className="flex items-center gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#E8F3EA] text-[#0A5030]"><Sprout size={17}/></span><div className="min-w-0"><h3 className="truncate text-sm font-semibold text-[#17251D]">{item.crop}{item.variety ? ` · ${item.variety}` : ""}</h3><p className="mt-0.5 text-xs text-[#64748B]">{item.growth_stage === "ready" ? "Ready" : "Growing"} · {formatNumber(item.plant_count)} plants</p></div></div>
            <div className="mt-4 flex items-center justify-between gap-3"><p className="text-sm font-medium text-[#0A5030]">{new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(item.price_per_plant)} / plant</p><Link href={`/marketplace?search=${encodeURIComponent(item.crop || "")}`} className="text-sm font-semibold text-[#0A5030] underline">View options</Link></div>
          </article>)}
        </div> : <p className="rounded-lg border border-dashed bg-[#F7F9F7] p-4 text-sm text-[#64748B]">No seedlings are listed right now. Check the marketplace again later.</p>}
      </section>

      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-[#0A5030] p-5 text-white sm:p-6">
        <div><h2 className="font-semibold">Ready to find plants for your farm?</h2><p className="mt-1 text-sm text-white/80">Compare published listings and send an order request to a nursery.</p></div>
        <Link href="/marketplace" className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-[#0A5030] hover:bg-[#F2F8F3]">Visit marketplace <ArrowRight size={15}/></Link>
      </section>
  </div>;
}
