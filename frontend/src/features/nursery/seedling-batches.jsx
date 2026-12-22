"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Sprout } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/shared/page-header";
import { BatchEditor } from "@/features/nursery/batch-editor";
import { spaceName } from "@/features/nursery/space-name";
import { SeedlingCsvImport } from "@/features/nursery/seedling-csv-import";
import { SpaceEditor } from "@/features/nursery/space-editor";
import { PolyhouseMap } from "@/features/nursery/polyhouse-map";
import { PhotoLinks } from "@/features/nursery/photo-picker";
import { apiClient } from "@/lib/api-client";
import { QUERY_KEYS, invalidateDomainQueries } from "@/lib/query-client";
import { triggerPdfDownload } from "@/lib/pdf-download";

const typeLabel = { shed: "Shed", polyhouse: "Polyhouse", shade_net: "Shade net" };
export function SeedlingBatches() {
  const queryClient = useQueryClient();
  const [sheds, setSheds] = useState([]); const [batches, setBatches] = useState([]); const [selectedShed, setSelectedShed] = useState(""); const [selectedBatch, setSelectedBatch] = useState("");
  const [trayPage, setTrayPage] = useState(0);
  const [selectedIds, setSelectedIds] = useState([]); const [selectedSpaceIds, setSelectedSpaceIds] = useState([]); const [spaceSearch, setSpaceSearch] = useState(""); const [spaceType, setSpaceType] = useState("all");
  const [editor, setEditor] = useState(null); const [spaceEditor, setSpaceEditor] = useState(null); const [notice, setNotice] = useState(""); const [archiving, setArchiving] = useState(false); const [spaceError, setSpaceError] = useState("");
  const [search, setSearch] = useState(""); const [stage, setStage] = useState("all"); const [status, setStatus] = useState("all"); const [loading, setLoading] = useState(true); const [error, setError] = useState(""); const [history, setHistory] = useState(null); const [passport, setPassport] = useState(null); const [passportLoading, setPassportLoading] = useState(false);
  const selectedShedRef = useRef(selectedShed);
  selectedShedRef.current = selectedShed;
  useEffect(() => { let cancelled = false; Promise.all([apiClient.listNurserySheds(), apiClient.listNurseryBatches()]).then(([spaces, records]) => { if (!cancelled) { const sorted = [...spaces].sort((a,b) => a.name.localeCompare(b.name)); setSheds(sorted); setBatches(records); setSelectedShed(sorted[0]?.id || ""); } }).catch(e => { if (!cancelled) setError(e.message || "Unable to load nursery batches."); }).finally(() => { if (!cancelled) setLoading(false); }); return () => { cancelled = true; }; }, []);
  const reloadImported = useCallback(async () => {
    const [spaces, records] = await Promise.all([apiClient.listNurserySheds(), apiClient.listNurseryBatches()]);
    await invalidateDomainQueries(queryClient, [QUERY_KEYS.nurseryBatches, QUERY_KEYS.nurserySheds, QUERY_KEYS.marketplaceListings, QUERY_KEYS.myListings, QUERY_KEYS.publicNurseries]);
    const sorted = spaces.sort((a, b) => a.name.localeCompare(b.name));
    setSheds(sorted);
    setBatches(records);
    if (!selectedShedRef.current && sorted.length) setSelectedShed(sorted[0].id);
    setSearch(""); setStage("all"); setStatus("all");
  }, [queryClient]);
  useEffect(() => {
    const onSynced = () => {
      void reloadImported()
        .then(() => setNotice("Offline batch changes synced."))
        .catch((err) => setError(err?.message || "Synced offline changes, but failed to refresh batches."));
    };
    window.addEventListener("krishinest:offline-synced", onSynced);
    return () => window.removeEventListener("krishinest:offline-synced", onSynced);
  }, [reloadImported]);
  const shed = sheds.find(item => item.id === selectedShed);
  const visibleSpaces = useMemo(() => sheds.filter(item => (spaceType === "all" || item.structure_type === spaceType) && spaceName(item).toLowerCase().includes(spaceSearch.trim().toLowerCase())), [sheds, spaceType, spaceSearch]);
  const shown = useMemo(() => batches.filter(item => item.shed_id === selectedShed && (stage === "all" || item.growth_stage === stage) && (status === "all" || item.status === status) && `${item.batch_name || ""} ${item.crop} ${item.variety} ${item.section} ${item.id}`.toLowerCase().includes(search.trim().toLowerCase())).sort((a,b) => a.section.localeCompare(b.section) || a.crop.localeCompare(b.crop)), [batches, selectedShed, search, stage, status]);
  const selected = shown.find(item => item.id === selectedBatch);
  useEffect(() => { setTrayPage(0); }, [selectedBatch, selected?.tray_count]);
  useEffect(() => {
    let active = true;
    setPassport(null);
    if (!selectedBatch || selected?.is_sample) return () => {};
    setPassportLoading(true);
    apiClient.getBatchPassport(selectedBatch)
      .then(data => { if (active) setPassport(data); })
      .catch(() => { if (active) setPassport(null); })
      .finally(() => { if (active) setPassportLoading(false); });
    return () => { active = false; };
  }, [selectedBatch, selected?.is_sample]);
  async function issueOrRotatePassport(batchId) {
    setPassportLoading(true); setError("");
    try { const issued = await apiClient.issueBatchPassport(batchId); setPassport(issued); setNotice("Plant passport issued."); }
    catch (err) { setError(err.message || "Could not issue plant passport."); }
    finally { setPassportLoading(false); }
  }
  async function revokeSelectedPassport(batchId) {
    setPassportLoading(true); setError("");
    try { await apiClient.revokeBatchPassport(batchId); setPassport(old => old ? { ...old, revoked: true } : null); setNotice("Plant passport revoked."); }
    catch (err) { setError(err.message || "Could not revoke plant passport."); }
    finally { setPassportLoading(false); }
  }
  async function anchorPassportsNow(batchId) {
    setPassportLoading(true); setError("");
    try {
      const res = await apiClient.anchorPassports();
      const fresh = await apiClient.getBatchPassport(batchId).catch(() => null);
      if (fresh) setPassport(fresh);
      setNotice(res.anchored_count > 0 ? `Anchored ${res.anchored_count} passport(s) in block #${res.block_number}.` : (res.message || "Already anchored."));
    } catch (err) {
      setError(err.message || "Could not anchor passport on-chain.");
    } finally {
      setPassportLoading(false);
    }
  }
  async function showHistory(id) { try { setHistory(await apiClient.nurseryBatchHistory(id)); } catch (err) { setError(err.message || "Unable to load batch history."); } }
  async function saveSpace(saved) {
    const spaces = await apiClient.listNurserySheds();
    await invalidateDomainQueries(queryClient, [QUERY_KEYS.nurserySheds, QUERY_KEYS.nurseryBatches]);
    setSheds(spaces.sort((a, b) => a.name.localeCompare(b.name))); setSelectedShed(saved.id); setSelectedBatch(""); setSelectedIds([]); setSpaceEditor(null); setEditor(null); setNotice("Growing space saved."); setError("");
  }
  async function deleteSpace(space) {
    const contained = batches.filter(batch => batch.shed_id === space.id);
    const detail = contained.length ? ` This also permanently deletes ${contained.length} batch${contained.length === 1 ? "" : "es"} and their history. Batches linked to orders cannot be deleted.` : " It has no batches.";
    if (!window.confirm(`Permanently delete ${spaceName(space)}?${detail} This cannot be undone.`)) return;
    setArchiving(true); setError(""); setSpaceError("");
    try { await apiClient.deleteNurseryShed(space.id, contained.length ? contained.map(batch => batch.id) : null); const [spaces, records] = await Promise.all([apiClient.listNurserySheds(), apiClient.listNurseryBatches()]); await invalidateDomainQueries(queryClient, [QUERY_KEYS.nurseryBatches, QUERY_KEYS.nurserySheds, QUERY_KEYS.marketplaceListings, QUERY_KEYS.myListings, QUERY_KEYS.publicNurseries]); setSheds(spaces.sort((a, b) => a.name.localeCompare(b.name))); setBatches(records); setSelectedShed(spaces[0]?.id || ""); setSelectedBatch(""); setSelectedIds([]); setSelectedSpaceIds(current => current.filter(id => id !== space.id)); setHistory(null); setEditor(null); setSpaceEditor(null); setNotice("Growing space and its batches deleted."); }
    catch (err) { setSpaceError(err.message || "Could not delete the growing space."); } finally { setArchiving(false); }
  }
  async function deleteSelectedSpaces() {
    const records = sheds.filter(item => selectedSpaceIds.includes(item.id));
    if (!records.length) return;
    const batchCount = batches.filter(item => selectedSpaceIds.includes(item.shed_id)).length;
    if (!window.confirm(`Permanently delete ${records.length} selected growing space${records.length === 1 ? "" : "s"} and ${batchCount} associated batch${batchCount === 1 ? "" : "es"} and their history? Spaces with batches linked to orders cannot be deleted. This cannot be undone.`)) return;
    setArchiving(true); setError(""); setNotice("");
    const deleted = [], failures = [];
    for (const space of records) {
      const ids = batches.filter(item => item.shed_id === space.id).map(item => item.id);
      try { await apiClient.deleteNurseryShed(space.id, ids.length ? ids : null); deleted.push(space.id); }
      catch (err) { failures.push(`${spaceName(space)}: ${err.message || "Could not delete."}`); }
    }
    if (deleted.length) {
      const remaining = sheds.filter(space => !deleted.includes(space.id));
      await invalidateDomainQueries(queryClient, [QUERY_KEYS.nurseryBatches, QUERY_KEYS.nurserySheds, QUERY_KEYS.marketplaceListings, QUERY_KEYS.myListings, QUERY_KEYS.publicNurseries]);
      setSheds(remaining); setBatches(current => current.filter(batch => !deleted.includes(batch.shed_id)));
      setSelectedSpaceIds(current => current.filter(id => !deleted.includes(id)));
      if (deleted.includes(selectedShed)) { setSelectedShed(remaining[0]?.id || ""); setSelectedBatch(""); setSelectedIds([]); setHistory(null); setEditor(null); }
      if (spaceEditor?.space && deleted.includes(spaceEditor.space.id)) setSpaceEditor(null);
      setNotice(`${deleted.length} growing space${deleted.length === 1 ? "" : "s"} deleted.`);
    }
    if (failures.length) setError(failures.join(" "));
    setArchiving(false);
  }
  async function deleteBatch(item) {
    if (!window.confirm(`Permanently delete ${item.crop} in ${item.section}, including its history? This cannot be undone.`)) return;
    setArchiving(true); setError("");
    try { await apiClient.deleteNurseryBatch(item.id); const [spaces, records] = await Promise.all([apiClient.listNurserySheds(), apiClient.listNurseryBatches()]); await invalidateDomainQueries(queryClient, [QUERY_KEYS.nurseryBatches, QUERY_KEYS.nurserySheds, QUERY_KEYS.marketplaceListings, QUERY_KEYS.myListings, QUERY_KEYS.publicNurseries]); setSheds(spaces.sort((a, b) => a.name.localeCompare(b.name))); setBatches(records); setSelectedIds(current => current.filter(id => id !== item.id)); setSelectedBatch(""); setEditor(null); setHistory(null); setNotice("Batch deleted."); }
    catch (err) { setError(err.message || "Could not delete the batch."); } finally { setArchiving(false); }
  }
  async function deleteSelected() {
    const records = batches.filter(item => item.shed_id === selectedShed && selectedIds.includes(item.id));
    if (!records.length || !window.confirm(`Permanently delete ${records.length} selected batch${records.length === 1 ? "" : "es"} and their history? Batches linked to orders cannot be deleted. This cannot be undone.`)) return;
    setArchiving(true); setError(""); setNotice("");
    const deleted = [], failures = [];
    for (const item of records) {
      try { await apiClient.deleteNurseryBatch(item.id); deleted.push(item.id); }
      catch (err) { failures.push(`${item.crop} (${item.id.slice(0, 8)}): ${err.message || "Could not delete."}`); }
    }
    setBatches(current => current.filter(item => !deleted.includes(item.id)));
    setSelectedIds(current => current.filter(id => !deleted.includes(id)));
    if (deleted.includes(selectedBatch)) { setSelectedBatch(""); setHistory(null); }
    if (editor?.batch && deleted.includes(editor.batch.id)) setEditor(null);
    if (deleted.length) {
      await invalidateDomainQueries(queryClient, [QUERY_KEYS.nurseryBatches, QUERY_KEYS.nurserySheds, QUERY_KEYS.marketplaceListings, QUERY_KEYS.myListings, QUERY_KEYS.publicNurseries]);
      setNotice(`${deleted.length} batch${deleted.length === 1 ? "" : "es"} deleted.`);
      try { const spaces = await apiClient.listNurserySheds(); setSheds(spaces.sort((a, b) => a.name.localeCompare(b.name))); }
      catch { failures.push("Could not refresh growing space occupancy. Reload the page."); }
    }
    if (failures.length) setError(failures.join(" "));
    setArchiving(false);
  }
  async function refresh(saved) {
    const [spaces, records] = await Promise.all([apiClient.listNurserySheds(), apiClient.listNurseryBatches()]);
    await invalidateDomainQueries(queryClient, [QUERY_KEYS.nurseryBatches, QUERY_KEYS.nurserySheds, QUERY_KEYS.marketplaceListings, QUERY_KEYS.myListings, QUERY_KEYS.publicNurseries]);
    setSheds(spaces.sort((a, b) => a.name.localeCompare(b.name))); setBatches(records); setSelectedBatch(saved.id); setEditor(null); setNotice("Batch saved successfully."); setError("");
  }
  async function archiveBatch(item) {
    if (!window.confirm(`Archive ${item.crop} in ${item.section}? It will be closed and its history will remain available. Pending orders cannot be fulfilled until it is active again.`)) return;
    setArchiving(true); setError("");
    try {
      const keys = ["batch_name", "crop", "variety", "sowing_date", "planting_date", "expected_ready_date", "seasonal_suitability", "seed_lot_id", "seed_quantity", "germinated_count", "plant_count", "tray_count", "plants_per_tray", "growth_stage", "shed_id", "section", "is_sample", "notes", "photo_file_ids"];
      const payload = Object.fromEntries(keys.map(key => [key, item[key] ?? (key === "photo_file_ids" ? [] : key === "is_sample" ? false : ["planting_date", "expected_ready_date", "tray_count", "plants_per_tray", "seed_lot_id"].includes(key) ? null : "")]));
      await apiClient.updateNurseryBatch(item.id, { ...payload, status: "closed", revision: item.revision || 1 });
      await refresh(item); setNotice("Batch archived. You can reopen it by editing its status."); setHistory(null);
    } catch (err) { setError(err.message || "Could not archive this batch."); } finally { setArchiving(false); }
  }
  return <div className="space-y-5 pb-8">
    <PageHeader
      title="Seedling batches"
      description="Select a polyhouse or shed to manage its sections, seedling batches, trays, and passports."
      breadcrumbs={[{ label: "Nursery", href: "/nursery" }, { label: "Seedling batches" }]}
      actions={<button type="button" onClick={() => { setSpaceEditor({ mode: "add" }); setEditor(null); setNotice(""); }} className="inline-flex items-center gap-2 rounded-lg bg-[#0A5030] px-4 py-2 text-sm font-semibold text-white hover:bg-[#083f26]">+ Add shed or polyhouse</button>}
    />
    {notice && <div role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</div>}
    {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
    <SeedlingCsvImport spaces={sheds} onImported={reloadImported}/>
    {spaceEditor && <SpaceEditor key={`${spaceEditor.mode}-${spaceEditor.space?.id || "new"}`} space={spaceEditor.space} onCancel={() => setSpaceEditor(null)} onSaved={saveSpace}/>}
    {loading ? <p className="text-sm text-[#64748B]">Loading your growing spaces…</p> : !sheds.length ? <div className="rounded-xl border border-dashed bg-white p-6 text-center"><p className="font-semibold text-[#17251D]">No growing spaces yet</p><p className="mt-1 text-sm text-[#64748B]">Add a polyhouse or shed above, then add its batches.</p><button type="button" onClick={() => setSpaceEditor({ mode: "add" })} className="mt-3 rounded-lg bg-[#0A5030] px-4 py-2 text-sm font-semibold text-white">Add your first growing space</button></div> : <>
      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[#17251D]">Polyhouses and growing spaces</h2>
            <p className="text-xs text-[#64748B]">Showing {visibleSpaces.length} of {sheds.length} {sheds.length === 1 ? "space" : "spaces"} in your nursery.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <input className="w-full rounded-lg border border-[#cbd5ce] bg-white px-3 py-2 text-sm sm:w-56" aria-label="Search growing spaces" placeholder="Search growing spaces" value={spaceSearch} onChange={e => setSpaceSearch(e.target.value)}/>
            <select className="rounded-lg border border-[#cbd5ce] bg-white px-3 py-2 text-sm" aria-label="Filter by space type" value={spaceType} onChange={e => setSpaceType(e.target.value)}>
              <option value="all">All types</option>
              <option value="polyhouse">Polyhouse</option>
              <option value="shed">Shed</option>
              <option value="shade_net">Shade net</option>
            </select>
          </div>
        </div>
        {(visibleSpaces.length > 0 || selectedSpaceIds.length > 0) && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e2eae3] bg-white px-4 py-2.5 text-sm">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex cursor-pointer items-center gap-2 font-medium text-[#17251D]">
                <input type="checkbox" className="accent-[#0A5030]" disabled={!visibleSpaces.length || archiving} checked={visibleSpaces.length > 0 && visibleSpaces.every(space => selectedSpaceIds.includes(space.id))} onChange={e => setSelectedSpaceIds(current => e.target.checked ? [...new Set([...current, ...visibleSpaces.map(space => space.id)])] : current.filter(id => !visibleSpaces.some(space => space.id === id)))}/>
                Select all visible
              </label>
              <span className="text-xs text-[#64748B]">{selectedSpaceIds.length} selected{selectedSpaceIds.length > visibleSpaces.filter(space => selectedSpaceIds.includes(space.id)).length ? ` (${selectedSpaceIds.length - visibleSpaces.filter(space => selectedSpaceIds.includes(space.id)).length} hidden by filters)` : ""}</span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" disabled={archiving || selectedSpaceIds.length !== 1} className="text-xs font-semibold text-[#0A5030] underline disabled:opacity-40" onClick={() => { const space = sheds.find(item => item.id === selectedSpaceIds[0]); if (space) { setSpaceEditor({ mode: "edit", space }); setEditor(null); setNotice(""); } }}>Edit selected</button>
              <button type="button" disabled={archiving || !selectedSpaceIds.length} onClick={() => void deleteSelectedSpaces()} className="text-xs font-semibold text-red-700 underline disabled:opacity-40">{archiving ? "Working..." : "Delete selected"}</button>
            </div>
          </div>
        )}
        <PolyhouseMap sheds={visibleSpaces} batches={batches} selectedId={selectedShed} selectedSpaceIds={selectedSpaceIds} selectionDisabled={archiving} onToggleSpace={(id, checked) => setSelectedSpaceIds(current => checked ? [...current, id] : current.filter(value => value !== id))} onSelect={id => { setSelectedShed(id); setSelectedBatch(""); setSelectedIds([]); setHistory(null); setEditor(null); setSpaceEditor(null); setSpaceError(""); setNotice(""); }}/>
      </section>

      {shed && (
        <div className="grid gap-5 lg:grid-cols-[1.5fr_1fr] lg:items-start">
          <section className="rounded-2xl border border-[#dce8df] bg-white p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#edf3ee] pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-[#e8f2e6] px-2.5 py-0.5 text-xs font-semibold text-[#0A5030]">{typeLabel[shed.structure_type] || "Shed"}</span>
                  {shed.is_sample && <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">Sample data</span>}
                </div>
                <h2 className="mt-1.5 text-xl font-bold text-[#17251D]">{spaceName(shed)}</h2>
                <p className="mt-1 text-xs text-[#64748B]">
                  {shed.sections.length} {shed.sections.length === 1 ? "section" : "sections"} ({shed.sections.join(", ")}) · {(shed.occupied || 0).toLocaleString()} / {shed.capacity.toLocaleString()} plants occupied
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => { setSpaceEditor({ mode: "edit", space: shed }); setEditor(null); setNotice(""); }} className="rounded-lg border border-[#b9d3bf] bg-white px-3 py-2 text-xs font-semibold text-[#0A5030] hover:bg-[#f2f8f4]">Edit name &amp; space</button>
                <button type="button" disabled={archiving} onClick={() => void deleteSpace(shed)} className="rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50">Delete space</button>
                <button type="button" onClick={() => { setEditor({ mode: "add" }); setNotice(""); }} className="rounded-lg bg-[#0A5030] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#083f26]">+ Add batch</button>
              </div>
            </div>

            <div className="mt-4 grid gap-2 sm:grid-cols-[1fr_140px_140px]">
              <input className="rounded-lg border border-[#cbd5ce] bg-[#fafcfa] px-3 py-2 text-sm focus:bg-white" aria-label="Search batches" placeholder="Search crop, batch, or section" value={search} onChange={e => setSearch(e.target.value)}/>
              <select className="rounded-lg border border-[#cbd5ce] bg-white px-3 py-2 text-sm" aria-label="Filter by batch status" value={status} onChange={e => setStatus(e.target.value)}>
                <option value="all">All statuses</option>
                <option value="active">Active</option>
                <option value="closed">Archived</option>
              </select>
              <select className="rounded-lg border border-[#cbd5ce] bg-white px-3 py-2 text-sm" aria-label="Filter by growth stage" value={stage} onChange={e => setStage(e.target.value)}>
                <option value="all">All stages</option>
                <option value="sown">Sown</option>
                <option value="germination">Germination</option>
                <option value="seedling">Seedling</option>
                <option value="ready">Ready</option>
              </select>
            </div>

            <div className="mt-3 flex flex-wrap gap-2 text-xs" aria-live="polite">
              <span className="rounded-full bg-[#f2f8f4] px-3 py-1 font-medium text-[#1e4a31]">{shown.length} matching {shown.length === 1 ? "batch" : "batches"}</span>
              <span className="rounded-full bg-[#f2f8f4] px-3 py-1 font-medium text-[#1e4a31]">{shown.reduce((sum, item) => sum + item.plant_count, 0).toLocaleString()} plants</span>
              <span className="rounded-full bg-[#f2f8f4] px-3 py-1 font-medium text-[#1e4a31]">{shown.reduce((sum, item) => sum + (item.tray_count || 0), 0).toLocaleString()} recorded trays{shown.some(item => item.tray_count == null) ? " (some unset)" : ""}</span>
            </div>

            {(shown.length > 0 || selectedIds.length > 0) && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#e5ede6] bg-[#fafcfa] px-3 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex cursor-pointer items-center gap-2 font-medium text-[#17251D]">
                    <input type="checkbox" className="accent-[#0A5030]" disabled={!shown.length || archiving} checked={shown.length > 0 && shown.every(item => selectedIds.includes(item.id))} onChange={e => setSelectedIds(current => e.target.checked ? [...new Set([...current, ...shown.map(item => item.id)])] : current.filter(id => !shown.some(item => item.id === id)))}/>
                    Select all visible
                  </label>
                  <span className="text-[#64748B]">{selectedIds.length} selected{selectedIds.length > shown.filter(item => selectedIds.includes(item.id)).length ? ` (${selectedIds.length - shown.filter(item => selectedIds.includes(item.id)).length} hidden)` : ""}</span>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button type="button" disabled={archiving || selectedIds.length !== 1} className="font-semibold text-[#0A5030] underline disabled:opacity-40" onClick={() => { const item = batches.find(record => record.id === selectedIds[0] && record.shed_id === selectedShed); if (item) { setSelectedBatch(item.id); setEditor({ mode: "edit", batch: item }); setNotice(""); } }}>Edit selected</button>
                  <button type="button" disabled={archiving || !selectedIds.length} className="font-semibold text-red-700 underline disabled:opacity-40" onClick={() => void deleteSelected()}>{archiving ? "Working..." : "Delete selected"}</button>
                </div>
              </div>
            )}

            {spaceError && <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{spaceError}</p>}
            {editor && <BatchEditor key={`${editor.mode}-${editor.batch?.id || shed.id}`} shed={shed} batch={editor.batch} onCancel={() => setEditor(null)} onSaved={refresh} onQueued={message => { setEditor(null); setNotice(message); }}/>}

            <div className="mt-5">
              <h3 className="mb-3 text-sm font-semibold text-[#17251D]">Batches in {spaceName(shed)}</h3>
              {shown.length ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  {shown.map(item => {
                    const isActive = selectedBatch === item.id;
                    return (
                      <div key={item.id} className={`rounded-xl border p-3 transition-all ${isActive ? "border-[#0A5030] bg-[#f4faf5] ring-2 ring-[#0A5030]/15" : "border-[#d8e6dc] bg-[#f9fcfa] hover:border-[#8bb699]"}`}>
                        <div className="flex items-center justify-between gap-2 pb-2">
                          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[#405349]">
                            <input type="checkbox" className="accent-[#0A5030]" disabled={archiving} checked={selectedIds.includes(item.id)} onChange={e => setSelectedIds(current => e.target.checked ? [...current, item.id] : current.filter(id => id !== item.id))}/>
                            <span className="truncate">{item.crop} {item.variety}</span>
                          </label>
                          <div className="flex shrink-0 items-center gap-1">
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${item.status === "closed" ? "bg-slate-200 text-slate-700" : "bg-[#dceee3] text-[#0A5030]"}`}>
                              {item.status === "closed" ? "Archived" : "Active"}
                            </span>
                            <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-medium capitalize text-[#405b48] border border-[#dce8df]">{item.growth_stage}</span>
                          </div>
                        </div>
                        <button type="button" aria-pressed={isActive} onClick={() => { setSelectedBatch(item.id); setHistory(null); }} className="block w-full rounded-lg border border-[#e3ede6] bg-white p-3 text-left text-sm hover:border-[#9ec2aa]">
                          <div className="flex items-start justify-between gap-2">
                            <strong className="text-[#17251D]">{item.batch_name || `${item.crop} · ${item.variety}`}</strong>
                            <span className="shrink-0 text-[11px] font-semibold text-[#0A5030]">{isActive ? "Viewing" : "Details →"}</span>
                          </div>
                          {item.batch_name && <span className="mt-0.5 block text-xs text-[#405b48]">{item.crop} · {item.variety}</span>}
                          <span className="mt-1 block text-xs text-[#53685b]">Batch #{item.id.slice(0, 8)} · {item.section}</span>
                          <span className="mt-1.5 block text-xs font-medium text-[#1e4a31]">{item.plant_count.toLocaleString()} plants · {item.tray_count == null ? "No trays set" : `${item.tray_count.toLocaleString()} trays`}</span>
                          <span className="mt-1 block text-[11px] text-[#64748B]">{item.is_sample ? "Sample · " : ""}Sown {item.sowing_date}{item.planting_date ? ` · Planted ${item.planting_date}` : ""}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-[#cbd5ce] bg-[#fafcfa] p-5 text-center text-sm text-[#64748B]">
                  <p>No batches match these filters in {spaceName(shed)}.</p>
                  <button type="button" onClick={() => { setEditor({ mode: "add" }); setNotice(""); }} className="mt-2 font-semibold text-[#0A5030] underline">+ Add a batch</button>
                </div>
              )}
            </div>
            <PhotoLinks ids={shed.photo_file_ids}/>
          </section>

          <aside className="rounded-2xl border border-[#dce8df] bg-white p-5 lg:sticky lg:top-20">
            <h2 className="text-lg font-semibold text-[#17251D]">Batch details</h2>
            {selected ? <>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#edf3ee] pb-3">
                <div className="flex items-center gap-2 text-[#0A5030]">
                  <Sprout size={19}/>
                  <h3 className="font-semibold">{selected.crop} · {selected.variety}</h3>
                </div>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${selected.status === "closed" ? "bg-slate-200 text-slate-700" : "bg-[#dceee3] text-[#0A5030]"}`}>{selected.status === "closed" ? "Archived" : "Active"}</span>
              </div>
              {selected.is_sample && <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">Sample batch — excluded from live KPIs, marketplace listings, and farmer orders.</p>}
              <p className="mt-2 break-all font-mono text-[11px] text-[#64748B]">ID: {selected.id}</p>
              <dl className="mt-3 grid grid-cols-2 gap-2.5 rounded-xl bg-[#f7faf7] p-3 text-sm">
                {[["Batch name",selected.batch_name || "Not named"],["Section",selected.section],["Sowing date",selected.sowing_date],["Planting date",selected.planting_date || "Not recorded"],["Expected ready date",selected.expected_ready_date || "Not recorded"],["Seeds sown",selected.seed_quantity.toLocaleString()],["Germinated",selected.germinated_count.toLocaleString()],["Current plants",selected.plant_count.toLocaleString()],["Number of trays",selected.tray_count?.toLocaleString() ?? "Not recorded"],["Plants per tray",selected.plants_per_tray?.toLocaleString() ?? "Not recorded"],["Total tray capacity",selected.tray_count && selected.plants_per_tray ? (selected.tray_count * selected.plants_per_tray).toLocaleString() + " plants" : "Not recorded"],["Stage",selected.growth_stage]].map(([label,value]) => (
                  <div key={label}><dt className="text-[11px] text-[#64748B]">{label}</dt><dd className="font-medium text-[#17251D]">{value}</dd></div>
                ))}
              </dl>
              <div className="mt-4 border-t border-[#edf3ee] pt-4">
                <h3 className="text-sm font-semibold text-[#17251D]">Trays in this batch</h3>
                {selected.tray_count ? <>
                  <p className="mt-1 text-xs text-[#64748B]">{selected.tray_count.toLocaleString()} trays · capacity {selected.plants_per_tray?.toLocaleString()} plants/tray.</p>
                  <div className="mt-2.5 grid grid-cols-2 gap-2">
                    {Array.from({ length: Math.max(0, Math.min(20, selected.tray_count - trayPage * 20)) }, (_, index) => trayPage * 20 + index + 1).map(number => (
                      <Link key={number} href={`/qr-check?shed=${encodeURIComponent(selected.shed_id)}&batch=${encodeURIComponent(selected.id)}&tray=${number}`} className="rounded-lg border border-[#cbded0] bg-[#f7fbf7] px-3 py-2 text-xs font-medium text-[#0A5030] hover:bg-[#edf7ed]">Tray {number} <span className="block text-[11px] font-normal text-[#64748B]">Generate QR</span></Link>
                    ))}
                  </div>
                  {selected.tray_count > 20 && <div className="mt-3 flex items-center gap-3 text-xs"><button type="button" disabled={!trayPage} onClick={() => setTrayPage(page => page - 1)} className="font-medium text-[#0A5030] underline disabled:opacity-40">Previous</button><span>{trayPage * 20 + 1}-{Math.min((trayPage + 1) * 20, selected.tray_count)} of {selected.tray_count}</span><button type="button" disabled={(trayPage + 1) * 20 >= selected.tray_count} onClick={() => setTrayPage(page => page + 1)} className="font-medium text-[#0A5030] underline disabled:opacity-40">Next</button></div>}
                </> : <p className="mt-1.5 text-xs text-[#64748B]">Edit this batch to record its tray count and capacity.</p>}
              </div>
              {selected.notes && <p className="mt-3 rounded-lg border border-[#edf3ee] bg-[#fafcfa] p-2.5 text-xs text-[#4b6253]">{selected.notes}</p>}
              <PhotoLinks ids={selected.photo_file_ids}/>
              {!selected.is_sample && (
                <div className="mt-4 rounded-xl border border-[#dce8df] bg-[#F7FBF7] p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-[#17251D]">Digital Plant Passport</h3>
                    {passport && !passport.revoked && <span className="rounded-full bg-[#DCEEE3] px-2 py-0.5 text-[11px] font-medium text-[#0A5030]">Active</span>}
                    {passport?.revoked && <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-medium text-red-800">Revoked</span>}
                  </div>
                  {passportLoading ? <p className="mt-2 text-xs text-[#64748B]">Checking passport status...</p> : passport ? (
                    <div className="mt-2 space-y-2">
                      <p className="break-all font-mono text-xs text-[#0A5030]"><Link className="underline" href={`/passport/${encodeURIComponent(passport.token)}`}>{passport.token}</Link></p>
                      <div className="flex flex-wrap items-center gap-3 text-xs">
                        <Link className="font-semibold text-[#0A5030] underline" href={`/passport/${encodeURIComponent(passport.token)}`}>Open public passport →</Link>
                        <button type="button" onClick={() => void issueOrRotatePassport(selected.id)} className="font-medium text-[#0A5030] underline">Rotate QR token</button>
                        <button type="button" onClick={() => void anchorPassportsNow(selected.id)} className="font-medium text-[#0A5030] underline">{passport.anchoring?.proof_valid ? "Re-anchor Merkle proof" : "Anchor on-chain"}</button>
                        {!passport.revoked && <button type="button" onClick={() => void revokeSelectedPassport(selected.id)} className="font-medium text-red-700 underline">Revoke</button>}
                      </div>
                      {passport.anchoring?.proof_valid && (
                        <p className="text-[11px] font-medium text-[#0A5030]">
                          Merkle proof anchored in block #{passport.anchoring.block_number} ({passport.anchoring.network})
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="mt-2 space-y-2">
                      <p className="text-xs text-[#64748B]">No live QR passport issued yet for this batch.</p>
                      <button type="button" onClick={() => void issueOrRotatePassport(selected.id)} className="rounded-lg bg-[#0A5030] px-3 py-1.5 text-xs font-semibold text-white">Issue plant passport QR</button>
                    </div>
                  )}
                </div>
              )}
              <div className="mt-4 flex flex-wrap gap-2 border-t border-[#edf3ee] pt-4">
                <button type="button" className="rounded-lg border border-[#b9d3bf] bg-white px-3 py-1.5 text-xs font-semibold text-[#0A5030] hover:bg-[#f2f8f4]" onClick={() => { setEditor({ mode: "edit", batch: selected }); setNotice(""); }}>Edit batch</button>
                <button type="button" className="rounded-lg border border-[#cbd5ce] bg-white px-3 py-1.5 text-xs font-medium text-[#314739] hover:bg-[#f7faf7]" onClick={() => void showHistory(selected.id)}>View history</button>
                {!selected.is_sample && <button type="button" className="rounded-lg border border-[#0A5030]/30 bg-white px-3 py-1.5 text-xs font-semibold text-[#0A5030] hover:bg-[#f2f8f4]" onClick={() => void apiClient.downloadBatchTraceabilityPdfBlob(selected.id).then((b) => triggerPdfDownload(b, `traceability-${selected.id.slice(0, 12)}.pdf`)).catch((err) => setError(err?.message || "PDF download failed."))}>Traceability PDF</button>}
                {selected.status === "active" && <button type="button" disabled={archiving} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50" onClick={() => void archiveBatch(selected)}>{archiving ? "Archiving..." : "Archive"}</button>}
                <button type="button" disabled={archiving} className="rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50" onClick={() => void deleteBatch(selected)}>Delete</button>
              </div>
              {history && <div className="mt-4 space-y-2 border-t border-[#edf3ee] pt-3"><h3 className="text-sm font-semibold">History</h3>{history.length ? history.map(item => <p className="text-xs text-[#64748B]" key={item.id}>{new Date(item.changed_at).toLocaleString()} · {item.current.plant_count} plants · {item.current.status}</p>) : <p className="text-xs text-[#64748B]">No history recorded.</p>}</div>}
            </> : (
              <div className="mt-4 rounded-xl border border-dashed border-[#d8e6dc] bg-[#f8fbf8] p-5 text-center">
                <Sprout className="mx-auto h-7 w-7 text-[#39824c]" aria-hidden="true"/>
                <p className="mt-2 text-sm font-medium text-[#17251D]">Choose a batch to inspect</p>
                <p className="mt-1 text-xs leading-relaxed text-[#64748B]">Click any batch card on the left to view tray QR labels, digital plant passports, growth history, and actions.</p>
                {shown.length > 0 && <button type="button" onClick={() => setSelectedBatch(shown[0].id)} className="mt-3 rounded-lg border border-[#b9d3bf] bg-white px-3 py-1.5 text-xs font-semibold text-[#0A5030] hover:bg-[#edf7ed]">Open {shown[0].batch_name || `${shown[0].crop} (${shown[0].variety})`}</button>}
              </div>
            )}
          </aside>
        </div>
      )}
    </>}
  </div>;
}
