"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { FileUp, Package, Plus, Search, Sprout, AlertTriangle } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth/auth-context";
import { useOfflineSync } from "@/features/offline/offline-context";
import { apiClient } from "@/lib/api-client";
import { SEED_TYPES } from "@/features/nursery/seed-catalogue";
import { SowingActivity } from "@/features/nursery/sowing-activity";
import { SeedOverview } from "@/features/nursery/seed-overview";
import { parseSeedLotCsv } from "@/features/nursery/seed-lot-csv";

const initial = { crop: "", variety: "", category: "vegetable", supplier: "", lot_number: "", quantity: "", unit: "seeds", low_stock_threshold: "", germination_rate: "", purity_percent: "", grade: "ungraded", grade_checked_on: "", grade_notes: "", expiry_date: "", notes: "" };
const labelClass = "block text-sm font-medium text-[#17251D]";
const inputClass = "mt-1 w-full rounded-lg border border-[#CBD5CE] bg-white px-3 py-2 text-sm";
const categories = { vegetable: "Vegetable", fruit: "Fruit", flower: "Flower", spice: "Spice", cereal: "Cereal and millet", pulse: "Pulse", oilseed: "Oilseed", medicinal: "Medicinal", forest: "Forest and timber", plantation: "Plantation crop", other: "Other" };

function localDate() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; }
function lotStatus(lot, today) {
  if (lot.expiry_date && lot.expiry_date < today) return "Expired";
  if (lot.quantity === 0) return "Out of stock";
  if (lot.low_stock_threshold != null && lot.quantity <= lot.low_stock_threshold) return "Low stock";
  return "Available";
}

export default function SeedsPage() {
  const { isAuthenticated, isLoading, role } = useAuth();
  const { online, enqueue } = useOfflineSync();
  const [lots, setLots] = useState([]); const [batches, setBatches] = useState([]); const [spaces, setSpaces] = useState([]);
  const [loading, setLoading] = useState(true); const [loaded, setLoaded] = useState(false); const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const [search, setSearch] = useState(""); const [category, setCategory] = useState("all"); const [status, setStatus] = useState("all");
  const [gradeFilter, setGradeFilter] = useState("all"); const [catalogSearch, setCatalogSearch] = useState(""); const [catalogCategory, setCatalogCategory] = useState("vegetable");
  const [form, setForm] = useState(null); const [editing, setEditing] = useState(null); const [busy, setBusy] = useState(false);
  const [selectedLots, setSelectedLots] = useState([]); const [deleting, setDeleting] = useState(false); const formRef = useRef(null);
  const [csvBusy, setCsvBusy] = useState(false); const [csvProgress, setCsvProgress] = useState(null); const [csvReport, setCsvReport] = useState(null); const csvInput = useRef(null);
  const today = localDate();
  const load = useCallback(async () => { setLoading(true); setError(""); try { const [seedLots, seedlingBatches, growingSpaces] = await Promise.all([apiClient.listSeedLots(), apiClient.listNurseryBatches(), apiClient.listNurserySheds()]); setLots(seedLots); setBatches(seedlingBatches); setSpaces(growingSpaces); setLoaded(true); } catch (err) { setError(err.message || "Unable to load your seed inventory."); } finally { setLoading(false); } }, []);
  useEffect(() => { if (isLoading) return; if (!isAuthenticated || role !== "nursery") { setLoading(false); return; } void load(); }, [isLoading, isAuthenticated, role, load]);
  useEffect(() => { const onSynced = () => { if (isAuthenticated && role === "nursery") void load(); }; window.addEventListener("krishinest:offline-synced", onSynced); return () => window.removeEventListener("krishinest:offline-synced", onSynced); }, [isAuthenticated, role, load]);
  useEffect(() => { if (editing && formRef.current) formRef.current.scrollIntoView({ behavior: "smooth", block: "start" }); }, [editing]);
  const visible = useMemo(() => { const q = search.trim().toLowerCase(); return lots.filter(lot => (!q || [lot.crop, lot.variety, lot.supplier, lot.lot_number].some(v => (v || "").toLowerCase().includes(q))) && (category === "all" || lot.category === category) && (status === "all" || lotStatus(lot, today) === status) && (gradeFilter === "all" || (lot.grade || "ungraded") === gradeFilter)); }, [lots, search, category, status, gradeFilter, today]);
  const set = (key, value) => setForm(old => ({ ...old, [key]: value }));
  function edit(lot) { setEditing(lot); setForm({ crop: lot.crop, variety: lot.variety, category: lot.category, supplier: lot.supplier || "", lot_number: lot.lot_number || "", quantity: String(lot.quantity), unit: lot.unit, low_stock_threshold: lot.low_stock_threshold == null ? "" : String(lot.low_stock_threshold), germination_rate: lot.germination_rate == null ? "" : String(lot.germination_rate), purity_percent: lot.purity_percent == null ? "" : String(lot.purity_percent), grade: lot.grade || "ungraded", grade_checked_on: lot.grade_checked_on || "", grade_notes: lot.grade_notes || "", expiry_date: lot.expiry_date || "", notes: lot.notes || "" }); setError(""); setNotice(""); }
  async function deleteLots(records) {
    if (!records.length || !window.confirm(`Delete ${records.length === 1 ? `${records[0].crop} (${records[0].variety})` : `${records.length} selected seed lots`} from your inventory?`)) return;
    setDeleting(true); setError(""); setNotice("");
    const failures = [], deleted = [];
    for (const lot of records) {
      try { await apiClient.deleteSeedLot(lot.id, lot.revision || 1); deleted.push(lot.id); }
      catch (err) { failures.push(`${lot.crop} (${lot.variety}): ${err.message || "Could not delete."}`); }
    }
    if (deleted.length) {
      setLots(current => current.filter(lot => !deleted.includes(lot.id)));
      setSelectedLots(current => current.filter(id => !deleted.includes(id)));
      if (editing && deleted.includes(editing.id)) { setForm(null); setEditing(null); }
      setNotice(`${deleted.length} seed lot${deleted.length === 1 ? "" : "s"} deleted.`);
    }
    if (failures.length) setError(failures.join(" "));
    setDeleting(false);
  }
  async function save(event) {
    event.preventDefault(); setError(""); setNotice("");
    const quantity = Number(form.quantity);
    const threshold = form.low_stock_threshold === "" ? null : Number(form.low_stock_threshold);
    if (form.unit === "seeds" && (!Number.isInteger(quantity) || (threshold !== null && !Number.isInteger(threshold)))) { setError("Seed counts and their low-stock threshold must be whole numbers."); return; }
    if (form.grade !== "ungraded" && (!form.grade_checked_on || !form.grade_notes.trim())) { setError("Enter an inspection date and notes for the grade."); return; }
    setBusy(true);
    const basePayload = { ...form, quantity, low_stock_threshold: threshold, germination_rate: form.germination_rate === "" ? null : Number(form.germination_rate), purity_percent: form.purity_percent === "" ? null : Number(form.purity_percent), grade_checked_on: form.grade === "ungraded" ? null : form.grade_checked_on, grade_notes: form.grade === "ungraded" ? "" : form.grade_notes, expiry_date: form.expiry_date || null };
    const payload = editing ? { ...basePayload, revision: editing.revision || 1 } : basePayload;
    if (!online) {
      await enqueue("seed_edit", editing?.id || null, payload, `${editing ? "Edit" : "New"} seed lot: ${payload.crop}`);
      setForm(null); setEditing(null); setNotice("Seed lot saved offline. Pending sync when connection returns."); setBusy(false); return;
    }
    try {
      if (editing) await apiClient.updateSeedLot(editing.id, payload); else await apiClient.createSeedLot(payload);
      setForm(null); setEditing(null); setNotice(editing ? "Seed lot updated." : "Seed lot added."); await load();
    } catch (err) {
      if (err?.status === 0) {
        await enqueue("seed_edit", editing?.id || null, payload, `${editing ? "Edit" : "New"} seed lot: ${payload.crop}`);
        setForm(null); setEditing(null); setNotice("Connection lost. Seed lot queued for offline sync.");
      } else {
        setError(err.message || "Unable to save the seed lot.");
      }
    } finally { setBusy(false); }
  }
  function downloadTemplate() {
    const csv = "crop,variety,category,quantity,unit,supplier,lot_number,low_stock_threshold,germination_rate,purity_percent,grade,grade_checked_on,grade_notes,expiry_date,notes\nTomato,Local,vegetable,100,seeds,,,,,,ungraded,,,,\n";
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = "seed-lots-template.csv"; link.click(); URL.revokeObjectURL(url);
  }
  async function importCsv(event) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;

    setCsvReport(null);
    setCsvProgress(null);
    setError("");
    setNotice("");
    if (!file.name.toLowerCase().endsWith(".csv")) {
      setCsvReport({ summary: "Choose a CSV file to import.", errors: [] });
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setCsvReport({ summary: "CSV files must be 2 MB or smaller.", errors: [] });
      return;
    }

    setCsvBusy(true);
    try {
      const { records, errors } = parseSeedLotCsv(await file.text());
      if (records.length > 100) {
        setCsvReport({ summary: "A CSV can contain at most 100 seed lots.", errors: [] });
        return;
      }
      if (errors.length) {
        setCsvReport({
          summary: "No seed lots were imported. Correct these rows and upload the CSV again.",
          errors,
        });
        return;
      }
      if (!records.length) {
        setCsvReport({ summary: "The CSV does not contain any seed lots.", errors: [] });
        return;
      }

      setCsvProgress({ completed: 0, total: records.length });
      let imported = 0;
      const failures = [];
      for (const [index, record] of records.entries()) {
        try {
          await apiClient.createSeedLot(record.payload);
          imported += 1;
        } catch (err) {
          failures.push(`Row ${record.line}: ${err.message || "Unable to create this seed lot."}`);
        }
        setCsvProgress({ completed: index + 1, total: records.length });
      }

      if (imported) {
        setSearch("");
        setCategory("all");
        setStatus("all");
        setGradeFilter("all");
        await load();
      }
      setCsvReport({
        summary: `Imported ${imported} of ${records.length} seed lots from ${file.name}.`,
        errors: failures,
      });
    } catch (err) {
      setCsvReport({
        summary: "The CSV could not be imported.",
        errors: [err.message || "Check the CSV format and try again."],
      });
    } finally {
      setCsvBusy(false);
      setCsvProgress(null);
    }
  }
  const field = (id, title, options = {}) => <label className={labelClass}>{title}{options.optional ? " (optional)" : ""}<input className={inputClass} type={options.type || "text"} required={!options.optional} min={options.min} max={options.max} step={options.step} maxLength={options.maxLength} value={form[id]} onChange={e => set(id, e.target.value)}/></label>;
  if (isLoading) return <p>Loading seed inventory…</p>;
  if (!isAuthenticated || role !== "nursery") return <div className="rounded-xl border bg-white p-6"><h1 className="text-xl font-bold">Nursery owner sign-in required</h1><p className="mt-2 text-sm text-[#64748B]">Sign in with a Nursery account to manage its seed inventory.</p><Link className="mt-4 inline-block text-sm font-medium text-[#0A5030]" href="/login">Sign in →</Link></div>;
  return <div className="space-y-6"><PageHeader title="Seed inventory" description="Manage your nursery’s seed lots and review sowing activity." breadcrumbs={[{ label: "Nursery", href: "/nursery" }, { label: "Seeds" }]} actions={<div className="flex flex-wrap gap-2"><input ref={csvInput} type="file" accept=".csv,text/csv" className="sr-only" aria-label="Choose seed lots CSV file" onChange={importCsv}/><Button type="button" variant="outline" disabled={csvBusy} onClick={() => csvInput.current?.click()}><FileUp size={16}/>{csvBusy ? "Importing CSV…" : "Upload CSV"}</Button><Button onClick={() => { setForm({ ...initial }); setEditing(null); setError(""); setNotice(""); }}><Plus size={16}/> Add seed lot</Button></div>}/>
    <div className="rounded-lg border border-[#cbded0] bg-[#F2F8F4] p-4 text-sm text-[#405349]">Seed lot quantities are updated manually. Adding or editing a seedling batch does not deduct seed stock automatically.</div>
    {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}{error.includes("changed elsewhere") && <button type="button" onClick={() => { setForm(null); void load(); }} className="ml-2 font-medium underline">Reload inventory</button>}</div>}{notice && <div role="status" className="rounded-lg bg-[#edf7ed] p-3 text-sm text-[#155b31]">{notice}</div>}
    {loaded && !loading && <><div className="grid grid-cols-1 gap-3 sm:grid-cols-3"><div className="rounded-xl border bg-white p-4"><div className="flex items-center gap-2 text-sm text-[#64748B]"><Package size={18}/> Seed lots</div><p className="mt-2 text-2xl font-semibold">{lots.length}</p></div><div className="rounded-xl border bg-white p-4"><div className="flex items-center gap-2 text-sm text-[#64748B]"><AlertTriangle size={18}/> Lots needing attention</div><p className="mt-2 text-2xl font-semibold">{lots.filter(lot => lotStatus(lot, today) !== "Available").length}</p></div><div className="rounded-xl border bg-white p-4"><div className="flex items-center gap-2 text-sm text-[#64748B]"><Sprout size={18}/> Seeds sown</div><p className="mt-2 text-2xl font-semibold">{batches.filter(b => !b.is_sample).reduce((sum, b) => sum + b.seed_quantity, 0).toLocaleString()}</p><p className="mt-1 text-xs text-[#64748B]">Across live batches; sample data excluded</p></div></div>
    <SeedOverview lots={lots} categories={categories} getStatus={lot => lotStatus(lot, today)} onCategory={value => { setCategory(value); document.getElementById("seed-lots")?.scrollIntoView({ behavior: "smooth" }); }} onStatus={value => { setStatus(value); document.getElementById("seed-lots")?.scrollIntoView({ behavior: "smooth" }); }}/></>}
    {form && <form ref={formRef} onSubmit={save} className="space-y-4 rounded-xl border bg-white p-5"><div className="flex justify-between gap-2"><h2 className="text-lg font-semibold">{editing ? "Edit seed lot" : "Add a seed lot"}</h2><button type="button" aria-label="Close form" onClick={() => setForm(null)}>✕</button></div><div className="grid gap-4 sm:grid-cols-2">{field("crop", "Crop", { maxLength: 100 })}{field("variety", "Variety", { maxLength: 100 })}<label className={labelClass}>Category<select className={inputClass} value={form.category} onChange={e => set("category", e.target.value)}>{Object.entries(categories).map(([value, name]) => <option value={value} key={value}>{name}</option>)}</select></label>{field("supplier", "Supplier", { optional: true, maxLength: 150 })}{field("lot_number", "Lot number", { optional: true, maxLength: 100 })}<label className={labelClass}>Unit<select disabled={!!editing} className={inputClass} value={form.unit} onChange={e => set("unit", e.target.value)}><option value="seeds">Seeds (count)</option><option value="kg">Kilograms</option></select></label>{field("quantity", "Quantity on hand", { type: "number", min: 0, max: 100000000, step: form.unit === "seeds" ? "1" : "any" })}{field("low_stock_threshold", "Low-stock threshold", { type: "number", min: 0, max: 100000000, step: form.unit === "seeds" ? "1" : "any", optional: true })}{field("germination_rate", "Tested germination (%)", { type: "number", min: 0, max: 100, step: "any", optional: true })}{field("purity_percent", "Tested purity (%)", { type: "number", min: 0, max: 100, step: "any", optional: true })}{field("expiry_date", "Expiry date", { type: "date", optional: true })}<label className={labelClass}>Internal grade<select className={inputClass} value={form.grade} onChange={e => set("grade", e.target.value)}><option value="ungraded">Not assessed</option><option value="A">Grade A</option><option value="B">Grade B</option><option value="C">Grade C</option></select></label>{form.grade !== "ungraded" && field("grade_checked_on", "Inspection date", { type: "date" })}</div>{form.grade !== "ungraded" && field("grade_notes", "Inspection notes and criteria", { maxLength: 1000 })}{field("notes", "Notes", { optional: true, maxLength: 1000 })}<p className="text-xs text-[#64748B]">Enter a threshold to receive a low-stock label. Germination is an optional recorded test result. Grades are manually entered and are not certification. A lot unit cannot be changed after creation.</p><Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save seed lot"}</Button></form>}
    {loading ? <p className="text-sm text-[#64748B]">Loading your seed lots…</p> : loaded ? <>
    <section id="seed-lots" className="space-y-3"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">Your seed lots</h2><p className="text-sm text-[#64748B]">Only records belonging to your nursery are shown.</p></div><div className="flex flex-wrap gap-2"><label className="relative"><Search className="absolute left-3 top-2.5 h-4 w-4 text-[#64748B]"/><span className="sr-only">Search seed lots</span><input className="rounded-lg border bg-white py-2 pl-9 pr-3 text-sm" placeholder="Search crop, supplier or lot" value={search} onChange={e => setSearch(e.target.value)}/></label><select aria-label="Filter by category" className="rounded-lg border bg-white px-3 py-2 text-sm" value={category} onChange={e => setCategory(e.target.value)}><option value="all">All categories</option>{Object.entries(categories).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select><select aria-label="Filter by status" className="rounded-lg border bg-white px-3 py-2 text-sm" value={status} onChange={e => setStatus(e.target.value)}><option value="all">All statuses</option><option>Available</option><option>Low stock</option><option>Out of stock</option><option>Expired</option></select><select aria-label="Filter by grade" className="rounded-lg border bg-white px-3 py-2 text-sm" value={gradeFilter} onChange={e => setGradeFilter(e.target.value)}><option value="all">All grades</option><option value="ungraded">Not assessed</option><option value="A">Grade A</option><option value="B">Grade B</option><option value="C">Grade C</option></select></div></div>{visible.length > 0 && <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3 text-sm"><label className="flex items-center gap-2"><input type="checkbox" checked={visible.every(lot => selectedLots.includes(lot.id))} onChange={e => setSelectedLots(current => e.target.checked ? [...new Set([...current, ...visible.map(lot => lot.id)])] : current.filter(id => !visible.some(lot => lot.id === id)))} />Select all visible</label><span>{selectedLots.length} selected</span><button type="button" disabled={deleting || selectedLots.length !== 1} className="font-medium text-[#0A5030] underline disabled:opacity-40" onClick={() => { const lot = lots.find(item => item.id === selectedLots[0]); if (lot) edit(lot); }}>Edit selected</button><button type="button" disabled={deleting || !selectedLots.length} className="font-medium text-red-700 underline disabled:opacity-40" onClick={() => void deleteLots(lots.filter(lot => selectedLots.includes(lot.id)))}>{deleting ? "Deleting..." : "Delete selected"}</button></div>}{!visible.length ? <div className="rounded-xl border border-dashed bg-white p-6 text-sm text-[#64748B]">{lots.length ? "No seed lots match these filters." : "No seed lots yet. Add one to start tracking your inventory."}</div> : <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{visible.map(lot => { const state = lotStatus(lot, today); return <article className={`rounded-xl border bg-white p-5 ${selectedLots.includes(lot.id) ? "border-[#0A5030] ring-1 ring-[#0A5030]" : ""}`} key={lot.id}><label className="mb-3 flex items-center gap-2 text-sm text-[#405349]"><input type="checkbox" checked={selectedLots.includes(lot.id)} onChange={e => setSelectedLots(current => e.target.checked ? [...current, lot.id] : current.filter(id => id !== lot.id))}/>Select {lot.crop} {lot.variety}</label><div className="flex items-start justify-between gap-3"><div><h3 className="font-semibold">{lot.crop} · {lot.variety}</h3><p className="mt-1 text-xs text-[#64748B]">{categories[lot.category]}{lot.lot_number ? ` · Lot ${lot.lot_number}` : ""}</p></div><span className={`rounded-full px-2 py-1 text-xs ${state === "Available" ? "bg-[#E8F5EA] text-[#0A5030]" : "bg-amber-50 text-amber-800"}`}>{state}</span></div><p className="mt-4 text-xl font-semibold text-[#0A5030]">{lot.quantity.toLocaleString()} {lot.unit}</p><div className="mt-3 space-y-1 text-sm text-[#64748B]"><p>Supplier: {lot.supplier || "Not recorded"}</p><p>Germination test: {lot.germination_rate == null ? "Not recorded" : `${lot.germination_rate}%`}</p><p>Purity test: {lot.purity_percent == null ? "Not recorded" : `${lot.purity_percent}%`}</p><p>Internal grade: {lot.grade && lot.grade !== "ungraded" ? `Grade ${lot.grade}` : "Not assessed"}</p>{lot.grade && lot.grade !== "ungraded" && <><p>Inspected: {lot.grade_checked_on}</p><p>Notes: {lot.grade_notes}</p></>}<p>Expiry: {lot.expiry_date || "Not recorded"}</p></div><div className="mt-4 flex gap-4"><button type="button" onClick={() => edit(lot)} className="text-sm font-medium text-[#0A5030] underline">Edit seed lot</button><button type="button" disabled={deleting} onClick={() => void deleteLots([lot])} className="text-sm font-medium text-red-700 underline disabled:opacity-40">Delete</button></div></article>; })}</div>}</section>
    <section className="rounded-xl border bg-white p-5"><h2 className="text-lg font-semibold">Import seed lots from CSV</h2><p className="mt-1 text-sm text-[#64748B]">Selecting a CSV imports its rows directly into your seed inventory. Each row creates a new lot; avoid uploading the same file twice.</p><p className="mt-2 text-xs text-[#64748B]">Required columns: <code>crop, variety, category, quantity</code>. Optional columns: <code>unit, supplier, lot_number, low_stock_threshold, germination_rate, purity_percent, grade, grade_checked_on, grade_notes, expiry_date, notes</code>. Unit defaults to <code>seeds</code>. Categories: {Object.keys(categories).join(", ")}.</p><div className="mt-4 flex flex-wrap gap-3"><button type="button" onClick={downloadTemplate} disabled={csvBusy} className="rounded-lg border px-3 py-2 text-sm font-medium text-[#0A5030]">Download CSV template</button><button type="button" onClick={() => csvInput.current?.click()} disabled={csvBusy} className="rounded-lg bg-[#0A5030] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{csvBusy ? "Importing..." : "Upload CSV"}</button></div><p className="mt-2 text-xs text-[#64748B]">Replace the sample row with your own seed lots before uploading. Maximum 100 rows.</p>{csvProgress && <p className="mt-3 text-sm text-[#405349]" role="status">Importing seed lots: {csvProgress.completed} of {csvProgress.total} processed…</p>}{csvReport && <div className={`mt-3 rounded-lg p-3 text-sm ${csvReport.errors.length ? "border border-amber-200 bg-amber-50 text-amber-900" : "bg-[#edf7ed] text-[#155b31]"}`} role={csvReport.errors.length ? "alert" : "status"}><p>{csvReport.summary}</p>{csvReport.errors.length > 0 && <ul className="mt-2 list-inside list-disc space-y-1">{csvReport.errors.map((message, index) => <li key={`${index}-${message}`}>{message}</li>)}</ul>}</div>}</section>
    <section className="rounded-xl border bg-white p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-lg font-semibold">Browse seed types</h2><p className="mt-1 text-sm text-[#64748B]">Common crop suggestions, not a stock list. Select a type to add your own lot.</p></div><div className="flex flex-wrap gap-2"><input aria-label="Search seed types" className="rounded-lg border px-3 py-2 text-sm" placeholder="Search seed types" value={catalogSearch} onChange={e => setCatalogSearch(e.target.value)}/><select aria-label="Seed type category" className="rounded-lg border bg-white px-3 py-2 text-sm" value={catalogCategory} onChange={e => setCatalogCategory(e.target.value)}>{Object.entries(categories).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></div></div><div className="mt-4 flex flex-wrap gap-2">{SEED_TYPES[catalogCategory].filter(name => name.toLowerCase().includes(catalogSearch.trim().toLowerCase())).map(name => <button type="button" key={name} onClick={() => { setForm({ ...initial, crop: name, category: catalogCategory }); setEditing(null); setError(""); setNotice(""); }} className="rounded-full border border-[#cbded0] bg-[#F2F8F4] px-3 py-1.5 text-sm text-[#0A5030] hover:border-[#0A5030]">{name} +</button>)}{!SEED_TYPES[catalogCategory].filter(name => name.toLowerCase().includes(catalogSearch.trim().toLowerCase())).length && <p className="text-sm text-[#64748B]">No suggestion found. You can enter any crop in a seed lot.</p>}</div><p className="mt-3 text-xs text-[#64748B]">Some plants are normally propagated by cuttings or grafts. The catalogue is a starting point and is not exhaustive.</p></section>
    <SowingActivity spaces={spaces} batches={batches}/></> : null}
  </div>;
}
