"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Award, Camera, History, Sprout } from "lucide-react";
import { ResponsiveContainer, LineChart, Line, CartesianGrid, XAxis, YAxis, Tooltip, Legend } from "recharts";
import { PageHeader } from "@/components/shared/page-header";
import { CameraCapture } from "@/components/shared/camera-capture";
import { useAuth } from "@/features/auth/auth-context";
import { apiClient, uploadFileViaBackend } from "@/lib/api-client";
import { compressImageFile } from "@/lib/image-compression";
import { useLowBandwidth } from "@/features/settings/low-bandwidth";
import { spaceName } from "@/features/nursery/space-name";

const input = "mt-1 w-full rounded-lg border border-[#cbd5ce] bg-white px-3 py-2 text-sm";
export default function QualityAssessmentPage() {
  const { isLoading: authLoading, isAuthenticated, role } = useAuth();
  const { lowBandwidth } = useLowBandwidth();
  const [spaces, setSpaces] = useState([]), [batches, setBatches] = useState([]), [shedId, setShedId] = useState(""), [batchId, setBatchId] = useState("");
  const [tray, setTray] = useState(""), [height, setHeight] = useState(""), [leaves, setLeaves] = useState(""), [file, setFile] = useState(null), [preview, setPreview] = useState("");
  const [compressedDataUrl, setCompressedDataUrl] = useState("");
  const [saveResult, setSaveResult] = useState(true);
  const [history, setHistory] = useState([]), [historyLoading, setHistoryLoading] = useState(false);
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState(""), [assessment, setAssessment] = useState(null);

  useEffect(() => {
    if (authLoading) return;
    if (!isAuthenticated || role !== "nursery") { setLoading(false); return; }
    let active = true;
    Promise.all([apiClient.listNurserySheds(), apiClient.listNurseryBatches()])
      .then(([s, b]) => { if (active) { setSpaces(s); setBatches(b); } })
      .catch(e => { if (active) setError(e.message || "Could not load nursery batches."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [authLoading, isAuthenticated, role]);

  const loadHistory = useCallback(async (selectedId) => {
    if (!selectedId) { setHistory([]); return; }
    setHistoryLoading(true);
    try {
      const items = await apiClient.listQualityAssessments(selectedId);
      setHistory(Array.isArray(items) ? items : []);
    } catch {
      setHistory([]);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isAuthenticated && role === "nursery" && batchId) void loadHistory(batchId);
    else setHistory([]);
  }, [batchId, isAuthenticated, role, loadHistory]);

  useEffect(() => { if (!file) { setPreview(""); return; } const url = URL.createObjectURL(file); setPreview(url); return () => URL.revokeObjectURL(url); }, [file]);
  const batch = batches.find(item => item.id === batchId && item.shed_id === shedId);
  function reset() { setAssessment(null); setError(""); }
  async function choose(event) {
    const next = event.target.files?.[0]; event.target.value = ""; if (!next) return; reset();
    if (!["image/jpeg", "image/png", "image/webp"].includes(next.type) || next.size > 15 * 1024 * 1024) { setFile(null); setCompressedDataUrl(""); setError("Choose a JPEG, PNG or WebP image."); return; }
    try {
      const compressed = await compressImageFile(next, { lowBandwidth });
      if (compressed.file.size > 5 * 1024 * 1024) { setFile(null); setCompressedDataUrl(""); setError("Image exceeds 5 MB after compression."); return; }
      setFile(compressed.file);
      setCompressedDataUrl(compressed.dataUrl);
    } catch {
      setFile(next);
      setCompressedDataUrl("");
    }
  }
  function handleCaptured(captured) {
    reset();
    setFile(captured.file);
    setCompressedDataUrl(captured.dataUrl);
  }
  async function assess(event) {
    event.preventDefault(); reset();
    if (!batch || !file) { setError("Select a batch and choose a tray photograph."); return; }
    setBusy(true);
    try {
      let photoFileId = null;
      if (saveResult) {
        try {
          const uploaded = await uploadFileViaBackend("seedling-images", file);
          photoFileId = uploaded?.file_id || uploaded?.id || null;
        } catch (uploadErr) {
          setError(uploadErr?.message || "Tray photo upload failed.");
          setBusy(false);
          return;
        }
      }
      const image = compressedDataUrl || await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error("Could not read this photo.")); reader.readAsDataURL(file); });
      const result = await apiClient.assessQuality({
        batch_id: batch.id,
        tray_number: tray === "" ? null : Number(tray),
        height_cm: height === "" ? null : Number(height),
        leaf_count: leaves === "" ? null : Number(leaves),
        image,
        save: saveResult,
        photo_file_id: photoFileId,
      });
      setAssessment(result);
      if (result?.saved) void loadHistory(batch.id);
    } catch (err) { setError(err.message || "Could not assess this photo."); } finally { setBusy(false); }
  }

  const trendData = history
    .slice()
    .reverse()
    .map((item) => ({
      date: item.created_at ? new Date(item.created_at).toLocaleDateString() : "",
      heightCm: item.height_cm ?? null,
      leafCount: item.leaf_count ?? null,
      observations: Array.isArray(item.assessment?.observations) ? item.assessment.observations.length : 0,
    }));

  if (authLoading || loading) return <p>Loading your nursery batches...</p>;
  if (!isAuthenticated || role !== "nursery") return <div className="rounded-xl border bg-white p-6"><h1 className="font-semibold">Nursery owner sign-in required</h1><p className="mt-2 text-sm text-slate-600">Sign in to assess batches recorded in your nursery.</p><Link href="/login" className="mt-3 inline-block text-sm text-green-800 underline">Sign in</Link></div>;
  return <div className="space-y-6"><PageHeader title="Seedling quality assessment" description="Review a tray photo alongside its recorded nursery batch details." breadcrumbs={[{ label: "Nursery", href: "/nursery" }, { label: "Seedling quality" }]}/>
    <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Photos are reviewed by an AI vision model. Its accuracy has not been measured against expert assessments, so verify its observations in person.</p>
    <div className="grid gap-6 lg:grid-cols-2"><form onSubmit={assess} className="space-y-4 rounded-xl border bg-white p-6"><h2 className="flex items-center gap-2 text-lg font-semibold"><Award className="text-green-800" size={20}/> New tray assessment</h2>
      <fieldset disabled={busy} className="space-y-4"><label className="block text-sm font-medium">Polyhouse or shed<select required className={input} value={shedId} onChange={e => { setShedId(e.target.value); setBatchId(""); setTray(""); reset(); }}><option value="">Select a growing space</option>{spaces.map(space => <option key={space.id} value={space.id}>{spaceName(space)}{space.is_sample ? " (sample)" : ""}</option>)}</select></label>
      <label className="block text-sm font-medium">Batch<select required disabled={!shedId} className={input} value={batchId} onChange={e => { setBatchId(e.target.value); setTray(""); reset(); }}><option value="">Select a batch</option>{batches.filter(item => item.shed_id === shedId).map(item => <option key={item.id} value={item.id}>{item.crop} - {item.variety} - {item.section} - {item.id.slice(0,8)}{item.is_sample ? " (sample)" : ""}</option>)}</select></label>
      {batch && <div className="rounded-lg bg-[#f2f8f3] p-3 text-sm"><p className="font-semibold">{batch.crop} - {batch.variety} {batch.is_sample ? "(sample)" : ""}</p><p className="mt-1 text-slate-600">Sown {batch.sowing_date} - {batch.growth_stage} - {batch.status === "closed" ? "Archived" : "Active"}</p><p className="mt-1 text-slate-600">Batch totals: {batch.seed_quantity.toLocaleString()} seeds, {batch.germinated_count.toLocaleString()} germinated, {batch.plant_count.toLocaleString()} plants.</p><p className="mt-1 text-slate-600">{batch.tray_count == null ? "Tray count not recorded" : `${batch.tray_count} trays, capacity ${batch.plants_per_tray} per tray`}</p></div>}
      <label className="block text-sm font-medium">Tray number (optional)<input className={input} type="number" min="1" max={batch?.tray_count || undefined} step="1" value={tray} disabled={!batch?.tray_count} onChange={e => { setTray(e.target.value); reset(); }}/><span className="mt-1 block text-xs font-normal text-slate-500">{batch?.tray_count ? `Select a number from 1 to ${batch.tray_count}.` : "Record a tray count in the batch to select a tray."}</span></label>
      <div className="grid grid-cols-2 gap-3"><label className="text-sm font-medium">Sample height in cm (optional)<input className={input} type="number" min="0.1" max="500" step="0.1" value={height} onChange={e => { setHeight(e.target.value); reset(); }}/></label><label className="text-sm font-medium">Sample true leaves (optional)<input className={input} type="number" min="0" max="1000" step="1" value={leaves} onChange={e => { setLeaves(e.target.value); reset(); }}/></label></div>
      <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" className="accent-[#0A5030]" checked={saveResult} onChange={e => setSaveResult(e.target.checked)}/>Save quality assessment to batch history</label>
      <CameraCapture disabled={busy} onCapture={handleCaptured} buttonLabel="Capture tray with rear camera" />
      <label className="block cursor-pointer rounded-lg border border-dashed border-green-300 bg-green-50 p-4 text-sm text-green-900"><span className="flex items-center gap-2 font-medium"><Camera size={18}/> Choose or take a tray photo</span><span className="mt-1 block text-xs">JPEG, PNG or WebP (compressed to {lowBandwidth ? "960px" : "1600px"} JPEG)</span><input className="mt-3 block w-full text-xs" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={choose}/></label>{preview && <div><img src={preview} alt="Selected tray for quality assessment" className="max-h-56 w-full rounded-lg object-contain"/><p className="mt-1 break-all text-xs text-slate-500">{file.name} ({Math.round(file.size / 1024)} KB)</p></div>}</fieldset>
      <p className="text-xs text-slate-500">Your image and selected batch details are sent to OpenRouter and its model provider. Enable &quot;Save quality assessment&quot; to retain it in your batch record.</p>{error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}<button disabled={busy || !batch || !file} type="submit" className="w-full rounded-lg bg-[#0A5030] px-4 py-3 font-semibold text-white disabled:opacity-50">{busy ? "Assessing photo..." : "Assess seedling quality"}</button>{!spaces.length && <p className="text-sm text-slate-600">Add a growing space and batch in <Link className="text-green-800 underline" href="/seedlings">Seedling batches</Link> first.</p>}</form>
      <section aria-live="polite" className="rounded-xl border bg-white p-6">{assessment ? <div className="space-y-5"><div><p className="text-xs font-semibold uppercase tracking-wide text-green-800">Advisory quality assessment {assessment.saved ? "· Saved" : ""}{assessment.classifier ? ` · ${assessment.classifier.classifier_label} (${Math.round(assessment.classifier.classifier_confidence * 100)}%)` : ""}</p><h2 className="mt-2 text-xl font-bold">{assessment.result.title}</h2><p className="mt-2 text-sm text-slate-600">{assessment.context.crop} - {assessment.context.variety} - Batch {assessment.batch_id}{assessment.tray_number ? ` - Tray ${assessment.tray_number}` : ""}{assessment.context.is_sample ? " - Sample data" : ""}</p><p className="mt-3 text-sm leading-6 text-slate-700">{assessment.result.assessment}</p></div>{[["Observations", assessment.result.observations], ["Suggested next steps", assessment.result.next_steps]].map(([label,items]) => <div key={label}><h3 className="font-semibold">{label}</h3><ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-700">{items.map((item,index) => <li key={index}>{item}</li>)}</ul></div>)}<button type="button" onClick={() => void apiClient.escalateExpertReview({ source_type: "quality_assessment", subject: `${assessment.context.crop} Batch ${assessment.batch_id}`, batch_id: assessment.batch_id, classifier_label: assessment.classifier?.classifier_label || assessment.result.title, classifier_confidence: assessment.classifier?.classifier_confidence ?? 0.65, model_version: assessment.classifier?.model_version || "horti-leaf-edge-v2.0", ai_draft: assessment.result.assessment }).then(() => setError("Submitted to expert verification queue.")).catch((err) => setError(err?.message || "Could not escalate."))} className="rounded-lg border border-[#0A5030] px-3 py-1.5 text-xs font-semibold text-[#0A5030] hover:bg-[#eaf5ec]">Escalate to Agriculture Expert</button><p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{assessment.result.uncertainty} This is an AI-assisted screening, not a certified grade. Check several trays and consult a nursery expert before sale or treatment.</p></div> : <div className="flex min-h-72 flex-col items-center justify-center text-center text-slate-500"><Sprout size={32} className="text-green-800"/><h2 className="mt-3 font-semibold text-slate-800">{busy ? "Assessing your tray" : "Your quality assessment will appear here"}</h2><p className="mt-1 text-sm">Select a batch and a clear photo to begin.</p></div>}</section></div>

    {batch && <section className="rounded-xl border bg-white p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-semibold"><History size={18} className="text-green-800"/> Saved assessment history &amp; trend</h2>
        <span className="text-xs text-slate-500">{history.length} saved assessment(s)</span>
      </div>
      {historyLoading ? <p className="text-sm text-slate-500">Loading saved assessments...</p> : !history.length ? <p className="text-sm text-slate-500">No saved quality assessments yet for this batch. Run an assessment with saving enabled to track trends.</p> : <>
        {trendData.length >= 1 && <div className="h-64 w-full"><ResponsiveContainer width="100%" height="100%"><LineChart data={trendData}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="date" fontSize={11}/><YAxis fontSize={11}/><Tooltip/><Legend/><Line type="monotone" dataKey="heightCm" name="Sample height (cm)" stroke="#0A5030" strokeWidth={2} connectNulls/><Line type="monotone" dataKey="leafCount" name="True leaves" stroke="#9a6700" strokeWidth={2} connectNulls/><Line type="monotone" dataKey="observations" name="Observations count" stroke="#2563eb" strokeWidth={2}/></LineChart></ResponsiveContainer></div>}
        <div className="grid gap-3 md:grid-cols-2">
          {history.map(item => <article key={item.id} className="rounded-lg border border-[#E2E8E3] bg-[#F7F9F7] p-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-[#17251D]">{item.assessment?.title || "Quality assessment"}</strong>
              <span className="text-xs text-slate-500">{item.created_at ? new Date(item.created_at).toLocaleString() : ""}</span>
            </div>
            <p className="mt-1 text-xs text-slate-600">{item.tray_number ? `Tray ${item.tray_number}` : "Batch sample"}{item.height_cm != null ? ` · ${item.height_cm} cm` : ""}{item.leaf_count != null ? ` · ${item.leaf_count} leaves` : ""}</p>
            <p className="mt-2 text-xs leading-5 text-slate-700">{item.assessment?.assessment}</p>
            {item.model && <p className="mt-1 text-[11px] text-slate-400">Model: {item.model}</p>}
          </article>)}
        </div>
      </>}
    </section>}
  </div>;
}
