"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { MapPin, Plus, Save, Navigation, Square } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { WeatherPlaceSearch } from "@/features/weather/weather-place-search";
import { FieldMap } from "@/features/farmer/field-map";
import { areaSquareMetres, formatArea } from "@/features/farmer/land-geometry";
import { useAuth } from "@/features/auth/auth-context";
import { apiClient } from "@/lib/api-client";

const blank = () => ({ name: "", location: "", boundary: [], water_source: "other", soil_notes: "", notes: "", crops: [], revision: 0 });
const input = "mt-1 w-full rounded-lg border border-[#d5e4d7] bg-white px-3 py-2 text-sm text-[#173d28] focus:outline-none focus:ring-2 focus:ring-[#0A5030]/30";
const button = "inline-flex items-center justify-center gap-2 rounded-lg bg-[#0A5030] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50";
const secondary = "inline-flex items-center justify-center gap-2 rounded-lg border border-[#cbded0] bg-white px-4 py-2.5 text-sm font-medium text-[#0A5030] disabled:opacity-50";
function toForm(field) { return { id: field.id, name: field.name, location: field.location || "", boundary: field.boundary, water_source: field.water_source, soil_notes: field.soil_notes || "", notes: field.notes || "", crops: field.crops || [], revision: field.revision }; }
function payload(form) { return { name: form.name.trim(), location: form.location.trim(), boundary: form.boundary, water_source: form.water_source, soil_notes: form.soil_notes, notes: form.notes, crops: form.crops.map(item => ({ ...item, planting_date: item.planting_date || null, expected_harvest_date: item.expected_harvest_date || null, expense: item.expense === "" || item.expense == null ? null : Number(item.expense) })), revision: form.revision }; }

export default function FarmsPage() {
  const { isAuthenticated, isLoading: authLoading, role, uid } = useAuth();
  const [fields, setFields] = useState([]), [loading, setLoading] = useState(true), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [form, setForm] = useState(null), [center, setCenter] = useState(null), [saving, setSaving] = useState(false), [walking, setWalking] = useState(false), [accuracy, setAccuracy] = useState(null);
  const watch = useRef(null), last = useRef(null), identity = useRef(null);
  identity.current = `${uid || ""}:${role}:${isAuthenticated}`;
  const stopWalk = useCallback(() => { if (watch.current !== null) navigator.geolocation.clearWatch(watch.current); watch.current = null; setWalking(false); }, []);
  useEffect(() => () => { if (watch.current !== null) navigator.geolocation.clearWatch(watch.current); }, []);
  useEffect(() => { stopWalk(); }, [uid, role, isAuthenticated, stopWalk]);
  const load = useCallback(async () => { const requestIdentity = identity.current; setLoading(true); setError(""); try { const records = await apiClient.listFarmerFields(); if (identity.current === requestIdentity) setFields(records); } catch (err) { if (identity.current === requestIdentity) setError(err.message); } finally { if (identity.current === requestIdentity) setLoading(false); } }, []);
  useEffect(() => { setFields([]); setForm(null); if (!authLoading && isAuthenticated && role === "farmer") void load(); else if (!authLoading) setLoading(false); }, [authLoading, isAuthenticated, role, uid, load]);
  const area = useMemo(() => areaSquareMetres(form?.boundary || []), [form?.boundary]);
  function startWalk() {
    if (!navigator.geolocation) { setError("GPS is unavailable in this browser."); return; }
    setError(""); setWalking(true); last.current = null;
    watch.current = navigator.geolocation.watchPosition(position => {
      const p = { lat: position.coords.latitude, lng: position.coords.longitude }; setAccuracy(Math.round(position.coords.accuracy));
      if (last.current && Math.abs(last.current.lat - p.lat) < 0.000015 && Math.abs(last.current.lng - p.lng) < 0.000015) return;
      last.current = p; setForm(previous => previous && previous.boundary.length < 500 ? { ...previous, boundary: [...previous.boundary, p] } : previous);
      setCenter(previous => previous || p);
    }, err => { setError(`GPS: ${err.message}. Check location permission and use HTTPS or localhost.`); stopWalk(); }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
  }
  async function save(event) {
    event.preventDefault(); if (form.boundary.length < 3 || area < 1) { setError("Mark at least three corners enclosing at least one square metre."); return; }
    const requestIdentity = identity.current;
    stopWalk(); setSaving(true); setError(""); setNotice("");
    try { const saved = form.id ? await apiClient.updateFarmerField(form.id, payload(form)) : await apiClient.createFarmerField(payload(form)); if (identity.current === requestIdentity) { setFields(previous => [saved, ...previous.filter(item => item.id !== saved.id)]); setForm(toForm(saved)); setNotice("Field saved. Area is an estimate from your boundary."); } }
    catch (err) { if (identity.current === requestIdentity) setError(err.message); } finally { setSaving(false); }
  }
  if (authLoading) return <p role="status">Checking account...</p>;
  if (!isAuthenticated || role !== "farmer") return <p role="alert">Sign in with a farmer account to manage land. <Link className="underline" href="/login">Sign in</Link></p>;
  return <div className="space-y-6 pb-10"><PageHeader title="My Lands" description="Select and preview your land, mark its boundary, and save its area." breadcrumbs={[{ label: "Farmer", href: "/farmer" }, { label: "My Lands" }]} actions={<button type="button" className={button} onClick={() => { stopWalk(); setForm(blank()); setCenter(null); setError(""); setNotice(""); }}><Plus size={17}/>Add land</button>}/>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}{notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
    <section className="space-y-3"><h2 className="text-lg font-bold">My Lands</h2>{loading ? <p role="status">Loading your fields...</p> : !fields.length ? <p className="rounded-xl border border-dashed bg-white p-5 text-sm text-slate-600">No saved fields yet. Add a field and mark its boundary to estimate its area.</p> : <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{fields.map(field => <button key={field.id} type="button" onClick={() => { stopWalk(); setForm(toForm(field)); setCenter(field.boundary[0] || null); setError(""); setNotice(""); }} className="rounded-xl border bg-white p-5 text-left hover:border-[#0A5030]"><span className="flex items-center gap-2 font-semibold"><MapPin size={18} className="text-[#0A5030]"/>{field.name}</span><span className="mt-2 block text-sm text-slate-600">{formatArea(field.area_m2)} · {field.water_source}</span><span className="mt-1 block text-xs text-slate-500">{field.location || "Location not named"}</span></button>)}</div>}</section>
    {form && <><form onSubmit={save} className="space-y-5 rounded-2xl border bg-white p-4 sm:p-6"><div><h2 className="text-lg font-bold">{form.id ? "Field overview & boundary" : "Add land"}</h2><p className="text-sm text-slate-600">Search near the field, tap corners on the map, or walk the boundary with GPS. You can drag points to correct them.</p></div>
      <div className="grid gap-4 sm:grid-cols-2"><label className="text-sm font-medium">Field name<input required maxLength={120} className={input} value={form.name} onChange={e => setForm({...form,name:e.target.value})} placeholder="North Field"/></label><label className="text-sm font-medium">Location name<input maxLength={200} className={input} value={form.location} onChange={e => setForm({...form,location:e.target.value})} placeholder="Village or place"/></label></div>
      <WeatherPlaceSearch onSelect={place => { setCenter({lat:place.lat,lng:place.lng}); setForm(previous => ({...previous, location:place.label})); }}/>
      <FieldMap points={form.boundary} onChange={points => setForm(previous => ({ ...previous, boundary: points }))} center={center}/>
      <div className="flex flex-wrap gap-2"><button type="button" className={secondary} onClick={walking ? stopWalk : startWalk}>{walking ? <Square size={16}/> : <Navigation size={16}/>} {walking ? "Stop walking" : "Walk boundary with GPS"}</button><button type="button" className={secondary} disabled={!form.boundary.length || walking} onClick={() => setForm({...form,boundary:form.boundary.slice(0,-1)})}>Undo last point</button><button type="button" className={secondary} disabled={!form.boundary.length || walking} onClick={() => setForm({...form,boundary:[]})}>Clear boundary</button></div>
      {walking && <p role="status" className="text-sm text-green-800">Recording GPS points{accuracy != null ? ` · reported accuracy ±${accuracy} m` : " · waiting for a location"}. Stop before saving.</p>}
      <p className="rounded-lg bg-[#eef7ef] p-3 text-sm"><strong>Estimated area:</strong> {form.boundary.length >= 3 ? formatArea(area) : "Mark at least three boundary points"} <span className="text-slate-500">({form.boundary.length} points)</span></p>
      {form.boundary.length > 0 && <details className="text-sm"><summary className="cursor-pointer font-medium text-[#0A5030]">Review or remove boundary points</summary><ol className="mt-2 max-h-48 space-y-1 overflow-auto">{form.boundary.map((point, index) => <li key={index} className="flex items-center justify-between gap-2">{index+1}. {point.lat.toFixed(6)}, {point.lng.toFixed(6)} <button type="button" disabled={walking} className="text-red-700 underline" onClick={() => setForm({...form,boundary:form.boundary.filter((_,i) => i !== index)})}>Remove</button></li>)}</ol></details>}
      <div className="grid gap-4 sm:grid-cols-2"><label className="text-sm font-medium">Water source<select className={input} value={form.water_source} onChange={e => setForm({...form,water_source:e.target.value})}><option value="borewell">Borewell</option><option value="canal">Canal</option><option value="rainfed">Rainfed</option><option value="other">Other</option></select></label><label className="text-sm font-medium">Soil test notes, if available<input className={input} maxLength={2000} value={form.soil_notes} onChange={e => setForm({...form,soil_notes:e.target.value})} placeholder="Enter measured results or report details"/></label><label className="text-sm font-medium sm:col-span-2">Field notes<textarea className={input} maxLength={2000} value={form.notes} onChange={e => setForm({...form,notes:e.target.value})}/></label></div>
      <p className="text-xs text-slate-500">Use field soil tests before regional estimates and discuss management decisions with a local expert.</p><button disabled={saving || walking} className={button}><Save size={16}/>{saving ? "Saving..." : "Save field"}</button></form>
    </>}
  </div>;
}
