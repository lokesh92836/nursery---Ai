"use client";

import { useEffect, useRef, useState } from "react";
import { PhotoPicker } from "@/features/nursery/photo-picker";
import { apiClient } from "@/lib/api-client";
import { spaceName } from "@/features/nursery/space-name";

export function SpaceEditor({ space, onCancel, onSaved }) {
  const nameInput = useRef(null);
  const [form, setForm] = useState(() => ({ name: spaceName(space), capacity: space?.capacity ?? "", sections: space?.sections?.join(", ") || "", structure_type: space?.structure_type || "polyhouse", is_sample: !!space?.is_sample, photo_file_ids: space?.photo_file_ids || [] }));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  useEffect(() => { nameInput.current?.focus(); }, []);
  const change = (key, value) => setForm(current => ({ ...current, [key]: value }));
  async function submit(event) {
    event.preventDefault(); setError(""); setBusy(true);
    try {
      const payload = { ...form, capacity: Number(form.capacity), sections: form.sections.split(",").map(value => value.trim()).filter(Boolean) };
      if (!payload.sections.length) { setError("Add at least one section."); return; }
      const saved = space ? await apiClient.updateNurseryShed(space.id, payload) : await apiClient.createNurseryShed(payload);
      await onSaved(saved);
    } catch (err) { setError(err.message || "Unable to save the growing space."); } finally { setBusy(false); }
  }
  const input = "mt-1 w-full rounded-lg border border-[#cbd5ce] bg-white px-3 py-2 text-sm";
  return <form onSubmit={submit} className="space-y-4 rounded-xl border border-[#bdd8c4] bg-white p-5 shadow-sm">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e5efe7] pb-3">
      <div><h2 className="text-base font-semibold text-[#17251D]">{space ? "Edit name and growing space" : "Add a growing space"}</h2><p className="mt-0.5 text-xs text-[#53685b]">Update the name, capacity, type, or sections.</p></div>
      <button type="button" onClick={onCancel} className="rounded-lg border border-[#cbd5ce] bg-white px-3 py-1.5 text-xs font-medium text-[#365f43] hover:bg-[#edf7ed]">Cancel</button>
    </div>
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-sm text-red-800">{error}</p>}
    <div className="grid gap-3 sm:grid-cols-2"><label className="text-sm font-medium">Polyhouse or shed name<input ref={nameInput} className={input} required maxLength={120} value={form.name} onChange={e => change("name", e.target.value)}/></label><label className="text-sm font-medium">Type<select className={input} value={form.structure_type} onChange={e => change("structure_type", e.target.value)}><option value="polyhouse">Polyhouse</option><option value="shed">Shed</option><option value="shade_net">Shade net</option></select></label><label className="text-sm font-medium">Plant capacity<input className={input} type="number" required min="1" max="10000000" value={form.capacity} onChange={e => change("capacity", e.target.value)}/></label><label className="text-sm font-medium">Sections, separated by commas<input className={input} required placeholder="Section A, Section B" value={form.sections} onChange={e => change("sections", e.target.value)}/></label></div>
    <p className="text-xs text-[#53685b]">Sections identify locations in a space. Add trays inside each batch.</p>
    {space?.is_sample && <p className="text-xs text-amber-900">This space contains sample data and is excluded from live stock.</p>}
    <PhotoPicker bucket="nursery-images" ids={form.photo_file_ids} onChange={ids => change("photo_file_ids", ids)} onBusyChange={setPhotoBusy}/>
    <div className="flex flex-wrap items-center gap-2 pt-1">
      <button type="submit" disabled={busy || photoBusy} className="rounded-lg bg-[#0A5030] px-4 py-2 text-sm font-semibold text-white hover:bg-[#083f26] disabled:opacity-50">{busy ? "Saving..." : "Save growing space"}</button>
      <button type="button" onClick={onCancel} className="rounded-lg border border-[#cbd5ce] bg-white px-4 py-2 text-sm font-medium text-[#365f43] hover:bg-[#edf7ed]">Cancel</button>
    </div>
  </form>;
}
