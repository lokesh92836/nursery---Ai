"use client";

import { useEffect, useState } from "react";
import { PhotoPicker } from "@/features/nursery/photo-picker";
import { spaceName } from "@/features/nursery/space-name";
import { useOfflineSync } from "@/features/offline/offline-context";
import { apiClient } from "@/lib/api-client";

const keys = ["batch_name", "crop", "variety", "sowing_date", "planting_date", "expected_ready_date", "seasonal_suitability", "seed_lot_id", "seed_quantity", "germinated_count", "plant_count", "tray_count", "plants_per_tray", "growth_stage", "shed_id", "section", "status", "is_sample", "notes", "photo_file_ids"];
const input = "mt-1 w-full rounded-lg border border-[#cbd5ce] bg-white px-3 py-2 text-sm";

export function BatchEditor({ shed, batch, onCancel, onSaved, onQueued }) {
  const { online, enqueue } = useOfflineSync();
  const [seedLots, setSeedLots] = useState([]);
  const [form, setForm] = useState(() => batch ? Object.fromEntries(keys.map(key => [key, batch[key] ?? (key === "photo_file_ids" ? [] : key === "is_sample" ? false : "")])) : { batch_name: "", crop: "", variety: "", sowing_date: "", planting_date: "", expected_ready_date: "", seasonal_suitability: "", seed_lot_id: "", seed_quantity: "", germinated_count: 0, plant_count: 0, tray_count: "", plants_per_tray: "", growth_stage: "sown", shed_id: shed.id, section: shed.sections[0] || "", status: "active", is_sample: !!shed.is_sample, notes: "", photo_file_ids: [] });
  const [busy, setBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [error, setError] = useState("");
  const [germEstimate, setGermEstimate] = useState(null);
  useEffect(() => {
    let active = true;
    apiClient.listSeedLots().then(lots => { if (active && Array.isArray(lots)) setSeedLots(lots); }).catch(() => {});
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!online || !form.crop?.trim() || !(Number(form.seed_quantity) > 0)) { setGermEstimate(null); return; }
    let active = true;
    const timer = setTimeout(() => {
      apiClient.estimateBatchGermination({
        crop: form.crop.trim(),
        variety: (form.variety || "").trim(),
        seed_lot_id: form.seed_lot_id || null,
        sowing_date: form.sowing_date || null,
        seasonal_suitability: (form.seasonal_suitability || "").trim(),
        seed_quantity: Number(form.seed_quantity),
      })
        .then(data => { if (active) setGermEstimate(data); })
        .catch(() => { if (active) setGermEstimate(null); });
    }, 350);
    return () => { active = false; clearTimeout(timer); };
  }, [online, form.crop, form.variety, form.seed_lot_id, form.sowing_date, form.seasonal_suitability, form.seed_quantity]);
  const update = (key, value) => setForm(current => ({ ...current, [key]: value }));
  async function save(event) {
    event.preventDefault();
    if (+form.germinated_count > +form.seed_quantity || +form.plant_count > +form.germinated_count) { setError("Current plants cannot exceed germinated seeds, and germinated seeds cannot exceed seeds sown."); return; }
    if (!!form.tray_count !== !!form.plants_per_tray) { setError("Enter both tray count and plants per tray."); return; }
    if (form.tray_count && +form.plant_count > +form.tray_count * +form.plants_per_tray) { setError("Current plants cannot exceed total tray capacity."); return; }
    setBusy(true); setError("");
    const payload = { ...form, planting_date: form.planting_date || null, expected_ready_date: form.expected_ready_date || null, seed_lot_id: form.seed_lot_id || null, seed_quantity: Number(form.seed_quantity), germinated_count: Number(form.germinated_count), plant_count: Number(form.plant_count), tray_count: form.tray_count ? Number(form.tray_count) : null, plants_per_tray: form.plants_per_tray ? Number(form.plants_per_tray) : null, ...(batch ? { revision: batch.revision || 1 } : {}) };
    if (!online) {
      await enqueue("batch_edit", batch?.id || null, payload, `${batch ? "Edit" : "New"} batch: ${payload.crop} (${payload.variety})`);
      setBusy(false);
      if (onQueued) onQueued(`Saved "${payload.crop} (${payload.variety})" offline. It will sync when connectivity returns.`);
      else onCancel();
      return;
    }
    try {
      const saved = batch ? await apiClient.updateNurseryBatch(batch.id, payload) : await apiClient.createNurseryBatch(payload);
      await onSaved(saved);
    } catch (err) {
      if (err?.status === 0) {
        await enqueue("batch_edit", batch?.id || null, payload, `${batch ? "Edit" : "New"} batch: ${payload.crop} (${payload.variety})`);
        if (onQueued) onQueued(`Saved "${payload.crop} (${payload.variety})" to Pending sync because the FastAPI backend could not be reached (${err.message || "network error"}).`);
        else onCancel();
      } else {
        const detail = err?.details?.[0]?.msg ? ` (${err.details[0].msg})` : "";
        setError(`${err.message || "Could not save this batch."}${detail}`);
      }
    } finally { setBusy(false); }
  }
  const field = (label, name, type = "text", required = true) => <label className="block text-xs font-medium text-[#314739]">{label}<input className={input} type={type} required={required} min={type === "number" ? (["seed_quantity", "tray_count", "plants_per_tray"].includes(name) ? 1 : 0) : undefined} max={type === "number" ? 10000000 : undefined} value={form[name]} onChange={e => update(name, e.target.value)}/></label>;
  return <form onSubmit={save} className="mt-5 space-y-4 rounded-xl border border-[#bdd8c4] bg-[#f7fbf7] p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ddebe0] pb-3">
      <div><h3 className="text-base font-semibold text-[#17251D]">{batch ? "Edit batch" : "Add new batch"}</h3><p className="text-xs text-[#53685b]">{spaceName(shed)}{shed.is_sample ? " · Sample data" : ""}</p></div>
      <button type="button" onClick={onCancel} className="rounded-lg border border-[#cbd5ce] bg-white px-3 py-1.5 text-xs font-medium text-[#365f43] hover:bg-[#edf7ed]">Cancel</button>
    </div>
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-sm text-red-800">{error}</p>}
    <div className="space-y-3 rounded-lg border border-[#e3ede5] bg-white p-3.5">
      <p className="text-xs font-bold uppercase tracking-wider text-[#397052]">1. Crop &amp; Schedule</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {field("Batch name (optional)", "batch_name", "text", false)}
        <label className="text-xs font-medium text-[#314739]">Section<select className={input} required value={form.section} onChange={e => update("section", e.target.value)}><option value="">Select section</option>{shed.sections.map(section => <option key={section} value={section}>{section}</option>)}</select></label>
        {field("Crop", "crop")}
        {field("Variety", "variety")}
        {field("Sowing date", "sowing_date", "date")}
        {field("Expected ready date (optional)", "expected_ready_date", "date", false)}
        {field("Planting date (optional)", "planting_date", "date", false)}
        {field("Seasonal suitability (optional)", "seasonal_suitability", "text", false)}
      </div>
    </div>
    <div className="space-y-3 rounded-lg border border-[#e3ede5] bg-white p-3.5">
      <p className="text-xs font-bold uppercase tracking-wider text-[#397052]">2. Seed &amp; Tray Counts</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {field("Seeds sown", "seed_quantity", "number")}
        {field("Germinated count", "germinated_count", "number")}
        {field("Current plants", "plant_count", "number")}
        {field("Number of trays (optional)", "tray_count", "number", false)}
        {field("Plant capacity per tray (optional)", "plants_per_tray", "number", false)}
        <label className="text-xs font-medium text-[#314739]">Seed lot (optional)<select className={input} value={form.seed_lot_id} onChange={e => update("seed_lot_id", e.target.value)}><option value="">No linked seed lot</option>{seedLots.map(lot => <option key={lot.id} value={lot.id}>{lot.crop} · {lot.variety}{lot.lot_number ? ` (${lot.lot_number})` : ""}{lot.grade && lot.grade !== "ungraded" ? ` · Grade ${lot.grade}` : ""}</option>)}</select></label>
      </div>
      {form.tray_count && form.plants_per_tray && <p className="text-xs font-medium text-[#0A5030]">Total tray capacity: {(+form.tray_count * +form.plants_per_tray).toLocaleString()} plants</p>}
      {germEstimate && <div className="rounded-lg border border-[#b9dcc2] bg-[#f4faf5] p-3 text-xs text-[#17251D]"><p className="font-semibold text-[#0A5030]">Pre-sowing Germination &amp; Survival Estimate ({germEstimate.confidence_level} confidence)</p><p className="mt-1">Expected germination: <strong>{germEstimate.expected_germination_pct}%</strong> ({germEstimate.germination_range_pct?.[0]}–{germEstimate.germination_range_pct?.[1]}%) ≈ <strong>{germEstimate.expected_germinated_count.toLocaleString()}</strong> seedlings · Estimated survival: <strong>{germEstimate.expected_survival_pct}%</strong> (≈ <strong>{germEstimate.expected_surviving_plants.toLocaleString()}</strong> plants)</p><ul className="mt-1 list-disc pl-4 text-[#53685b]">{germEstimate.factors?.slice(0, 3).map((f, i) => <li key={i}>{f}</li>)}</ul></div>}
    </div>
    <div className="space-y-3 rounded-lg border border-[#e3ede5] bg-white p-3.5">
      <p className="text-xs font-bold uppercase tracking-wider text-[#397052]">3. Stage, Status &amp; Notes</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-medium text-[#314739]">Growth stage<select className={input} value={form.growth_stage} onChange={e => update("growth_stage", e.target.value)}><option value="sown">Sown</option><option value="germination">Germination</option><option value="seedling">Seedling</option><option value="ready">Ready</option></select></label>
        <label className="text-xs font-medium text-[#314739]">Status<select className={input} value={form.status} onChange={e => update("status", e.target.value)}><option value="active">Active</option><option value="closed">Closed</option></select></label>
      </div>
      {field("Care notes (optional)", "notes", "text", false)}
      <PhotoPicker bucket="seedling-images" ids={form.photo_file_ids} onChange={ids => update("photo_file_ids", ids)} onBusyChange={setPhotoBusy}/>
    </div>
    <div className="flex flex-wrap items-center gap-2 pt-1">
      <button type="submit" disabled={busy || photoBusy} className="rounded-lg bg-[#0A5030] px-4 py-2 text-sm font-semibold text-white hover:bg-[#083f26] disabled:opacity-50">{busy ? "Saving..." : "Save batch"}</button>
      <button type="button" onClick={onCancel} className="rounded-lg border border-[#cbd5ce] bg-white px-4 py-2 text-sm font-medium text-[#365f43] hover:bg-[#edf7ed]">Cancel</button>
    </div>
  </form>;
}
