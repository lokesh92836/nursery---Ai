"use client";

import Link from "next/link";
import { BellPlus, CalendarDays, Layers3, MapPin, ShieldCheck, Sprout, Star, Truck } from "lucide-react";

const field = "mt-1.5 w-full rounded-xl border border-[#dce6dd] bg-white px-3 py-2.5 text-sm text-[#253b2d] outline-none transition focus:border-[#238356] focus:ring-2 focus:ring-[#d4eddd]";
const money = value => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(value);
function age(date) {
  if (!date) return "Not recorded";
  const days = Math.floor((Date.now() - new Date(`${date}T00:00:00`).getTime()) / 86400000);
  return Number.isFinite(days) ? `${Math.max(0, days)} days` : "Not recorded";
}
function displayDate(value) {
  if (!value) return "Not recorded";
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export function MarketplaceCard({ item, quantity, unit, canRequest = true, onQuantity, onUnit, onRequest, onFollow }) {
  const count = Number(quantity);
  const validQuantity = String(quantity).trim() !== "" && Number.isSafeInteger(count) && count > 0;
  const plants = count * (unit === "tray" ? item.plants_per_tray : 1);
  const unitPricePaise = Math.round(Number(unit === "tray" ? item.price_per_tray : item.price_per_plant) * 100);
  const total = Number.isFinite(count) && count > 0 ? (count * unitPricePaise) / 100 : 0;
  const ready = item.growth_stage === "ready";
  const placeLabel = item.nursery_location || [item.space, item.section].filter(Boolean).join(" / ") || "Location not recorded";
  return <article className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-[#e1ebe2] bg-white shadow-[0_4px_18px_rgba(23,62,38,0.04)] transition hover:border-[#c1d9c7] hover:shadow-[0_8px_28px_rgba(23,62,38,0.08)]">
    <div className="relative overflow-hidden bg-[#edf6ec] px-5 pb-5 pt-5">
      <div aria-hidden="true" className="absolute -right-6 -top-10 h-32 w-32 rounded-full border-[22px] border-white/40"/>
      <div className="relative flex items-start justify-between gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white text-[#36764c] shadow-sm"><Sprout size={22}/></div>
        <div className="flex flex-wrap justify-end gap-1.5">
          {item.delivery_available && <span className="inline-flex items-center gap-1 rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-medium text-[#246b3b]"><Truck size={11}/>Delivery</span>}
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${ready ? "bg-[#d8edda] text-[#246b3b]" : "bg-[#fff4d9] text-[#85600d]"}`}><span aria-hidden="true" className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-current align-middle"/>{ready ? "Ready" : "Growing"}</span>
        </div>
      </div>
      <p className="relative mt-5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#65806a]">{item.crop} seedlings</p>
      {item.nursery_name && <p className="relative mt-1 flex flex-wrap items-center gap-1.5 text-sm font-medium text-[#3d6850]">{item.nursery_public_id ? <Link href={`/nurseries/${encodeURIComponent(item.nursery_public_id)}`} className="underline hover:text-[#173d28]">{item.nursery_name}</Link> : item.nursery_name}{item.verified && <span className="inline-flex items-center gap-0.5 rounded-full bg-[#d8edda] px-2 py-0.5 text-[10px] font-semibold text-[#246b3b]"><ShieldCheck size={11}/>Verified</span>}{item.average_rating != null && <span className="inline-flex items-center gap-0.5 rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-semibold text-amber-700"><Star size={11} className="fill-amber-400 text-amber-500"/>{item.average_rating} ({item.review_count})</span>}</p>}
      <h3 className="relative mt-1 break-words text-xl font-semibold text-[#173d28]">{item.variety}</h3>
      <p className="relative mt-2 flex flex-wrap items-center gap-1.5 text-xs text-[#607a65]">
        <MapPin size={13}/>{placeLabel}
        {item.distance_km != null && <span className="rounded bg-white/80 px-1.5 py-0.5 font-semibold text-[#194d30]">{item.distance_km} km away</span>}
      </p>
    </div>
    <div className="flex flex-1 flex-col p-5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-xs text-[#718379]">Price per plant</p>
          <p className="mt-1 text-2xl font-semibold tracking-tight text-[#194d30]">{money(item.price_per_plant)} <span className="text-xs font-normal text-[#829188]">/ plant</span></p>
        </div>
        <p className="rounded-lg bg-[#f4f7f3] px-2.5 py-1.5 text-xs text-[#64776a]">Batch {item.batch_id.slice(0, 8)}</p>
      </div>
      <div className="mt-5 grid grid-cols-2 gap-x-3 gap-y-4 border-y border-[#edf1ed] py-4 text-sm">
        <div><p className="text-xs text-[#839087]">Age</p><p className="mt-1 font-medium text-[#35483a]">{age(item.sowing_date)}</p></div>
        <div><p className="text-xs text-[#839087]">Expected ready</p><p className="mt-1 flex items-center gap-1 font-medium text-[#35483a]"><CalendarDays size={13} className="text-[#7f9c86]"/>{displayDate(item.expected_ready_date)}</p></div>
        <div><p className="text-xs text-[#839087]">Available plants</p><p className="mt-1 font-medium text-[#35483a]">{Number(item.plant_count).toLocaleString("en-IN")}</p></div>
        <div><p className="text-xs text-[#839087]">Tray size</p><p className="mt-1 flex items-center gap-1 font-medium text-[#35483a]"><Layers3 size={13} className="text-[#7f9c86]"/>{item.plants_per_tray ? `${item.plants_per_tray} plants` : "Not recorded"}</p></div>
      </div>
      <div className="mt-4 flex flex-wrap justify-between gap-2 text-xs text-[#728278]"><span>Minimum: <strong className="text-[#405749]">{item.minimum_plants} plants</strong></span><span>Tray: <strong className="text-[#405749]">{item.price_per_tray ? money(item.price_per_tray) : "Not set"}</strong></span></div>
      <div className="mt-5 rounded-xl bg-[#f7faf6] p-3.5">
        <p className="text-xs font-semibold text-[#49604f]">Estimate your quantity</p>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <label className="text-xs text-[#6f8073]">Quantity<input aria-label={`Quantity for ${item.crop} ${item.variety}`} type="number" min="1" step="1" className={field} value={quantity} onChange={e => onQuantity(e.target.value)}/></label>
          <label className="text-xs text-[#6f8073]">Unit<select aria-label={`Unit for ${item.crop} ${item.variety}`} className={field} value={unit} onChange={e => onUnit(e.target.value)}><option value="plant">Plants</option>{item.price_per_tray && item.plants_per_tray && <option value="tray">Full trays</option>}</select></label>
        </div>
        <div className="mt-3 flex items-baseline justify-between gap-2"><span className="text-xs text-[#75857a]">Estimated subtotal</span><span className="text-base font-semibold text-[#184e2e]">{money(total)}</span></div>
        <p className="mt-1 text-xs text-[#7d8a80]">{plants.toLocaleString("en-IN")} plants; delivery charges to be confirmed.</p>
        {plants < item.minimum_plants && <p className="mt-2 text-xs text-amber-700">Below the minimum order of {item.minimum_plants} plants.</p>}
        {plants > item.plant_count && <p className="mt-2 text-xs text-amber-700">Above the available batch count ({Number(item.plant_count).toLocaleString("en-IN")}).</p>}
      </div>
      <div className="mt-auto pt-4">
        {canRequest && (
          <>
            <button type="button" disabled={!validQuantity || plants < item.minimum_plants || plants > item.plant_count} onClick={() => onRequest(item, count, unit)} className="w-full rounded-xl bg-[#145c36] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0a4928] disabled:cursor-not-allowed disabled:opacity-50">Request this plant</button>
            {!validQuantity && <p className="mt-2 text-xs text-amber-700">Enter a whole-number quantity greater than zero.</p>}
          </>
        )}
        {onFollow && <button type="button" onClick={() => onFollow(item)} className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#cfe0d2] bg-white px-3 py-2 text-xs font-medium text-[#2c6741] hover:bg-[#f4f9f4]"><BellPlus size={14}/> Follow for restock alerts</button>}
        <p className="mt-3 text-xs font-medium text-[#8a978e]">Contact nursery to enquire</p>
        <p className="mt-1 break-words text-sm font-semibold text-[#2c6741]">{item.contact}</p>
      </div>
    </div>
  </article>;
}
