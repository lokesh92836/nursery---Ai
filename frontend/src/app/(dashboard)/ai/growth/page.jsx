"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Sprout, CalendarDays, TrendingUp, Sparkles, History } from "lucide-react";
import { ResponsiveContainer, LineChart, Line, CartesianGrid, XAxis, YAxis, Tooltip, Legend } from "recharts";
import { PageHeader } from "@/components/shared/page-header";
import { useAuth } from "@/features/auth/auth-context";
import { apiClient } from "@/lib/api-client";
import { spaceName } from "@/features/nursery/space-name";
import { countHistory, growthMetrics } from "@/features/nursery/growth-metrics";

export default function GrowthPredictionPage() {
  const { isLoading: authLoading, isAuthenticated, role } = useAuth();
  const [spaces, setSpaces] = useState([]), [batches, setBatches] = useState([]), [spaceId, setSpaceId] = useState(""), [batchId, setBatchId] = useState("");
  const [revision, setRevision] = useState(0);
  const [history, setHistory] = useState([]), [prediction, setPrediction] = useState(null), [assessments, setAssessments] = useState([]);
  const [loading, setLoading] = useState(true), [historyLoading, setHistoryLoading] = useState(false), [error, setError] = useState(""), [historyError, setHistoryError] = useState("");
  const load = useCallback(async () => { setLoading(true); setError(""); try { const [s,b] = await Promise.all([apiClient.listNurserySheds(), apiClient.listNurseryBatches()]); setSpaces(s); setBatches(b); setRevision(value => value + 1); } catch (err) { setError(err.message || "Could not load nursery records."); } finally { setLoading(false); } }, []);
  useEffect(() => { if (authLoading) return; if (!isAuthenticated || role !== "nursery") { setLoading(false); return; } void load(); }, [authLoading, isAuthenticated, role, load]);
  useEffect(() => {
    if (!batchId) { setHistory([]); setPrediction(null); setAssessments([]); setHistoryLoading(false); setHistoryError(""); return; }
    let active = true;
    setHistory([]); setPrediction(null); setAssessments([]); setHistoryError(""); setHistoryLoading(true);
    Promise.all([
      apiClient.nurseryBatchHistory(batchId),
      apiClient.getBatchPrediction(batchId).catch(() => null),
      apiClient.listQualityAssessments(batchId).catch(() => []),
    ])
      .then(([hist, pred, qual]) => {
        if (!active) return;
        setHistory(countHistory(hist));
        setPrediction(pred);
        setAssessments(Array.isArray(qual) ? qual : []);
      })
      .catch(err => { if (active) setHistoryError(err.message || "Could not load batch history."); })
      .finally(() => { if (active) setHistoryLoading(false); });
    return () => { active = false; };
  }, [batchId, revision]);

  const batch = batches.find(item => item.id === batchId && item.shed_id === spaceId);
  const metrics = batch ? growthMetrics(batch) : null;
  const qualityTrend = assessments.slice().reverse().map((item) => ({
    date: item.created_at ? new Date(item.created_at).toLocaleDateString() : "",
    heightCm: item.height_cm ?? null,
    leafCount: item.leaf_count ?? null,
  }));

  if (authLoading || loading) return <p>Loading your nursery records...</p>;
  if (!isAuthenticated || role !== "nursery") return <div className="rounded-xl border bg-white p-6"><h1 className="font-semibold">Nursery owner sign-in required</h1><p className="mt-2 text-sm text-slate-600">Sign in to view your nursery batches.</p><Link href="/login" className="mt-3 inline-block text-sm text-green-800 underline">Sign in</Link></div>;
  const card = (title, value, note, Icon) => <div className="rounded-xl border bg-white p-4"><div className="flex justify-between gap-2"><p className="text-sm text-slate-500">{title}</p><Icon size={18} className="text-green-800"/></div><p className="mt-2 text-2xl font-bold text-[#0A5030]">{value}</p><p className="mt-1 text-xs text-slate-500">{note}</p></div>;
  return <div className="space-y-6"><PageHeader title="Growth and germination" description="Follow recorded nursery batches, ready-date estimates and quality trends." breadcrumbs={[{ label: "Nursery", href: "/nursery" }, { label: "Growth and germination" }]} actions={<button type="button" onClick={() => void load()} className="rounded-lg border bg-white px-3 py-2 text-sm font-medium text-green-800">Refresh records</button>}/>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    <section className="rounded-xl border bg-white p-5"><h2 className="font-semibold">Choose a batch</h2><div className="mt-3 grid gap-3 sm:grid-cols-2"><label className="text-sm font-medium">Polyhouse or shed<select className="mt-1 w-full rounded-lg border bg-white p-2" value={spaceId} onChange={e => { setSpaceId(e.target.value); setBatchId(""); }}><option value="">Select a growing space</option>{spaces.map(space => <option key={space.id} value={space.id}>{spaceName(space)}{space.is_sample ? " (sample)" : ""}</option>)}</select></label><label className="text-sm font-medium">Batch<select className="mt-1 w-full rounded-lg border bg-white p-2" disabled={!spaceId} value={batchId} onChange={e => setBatchId(e.target.value)}><option value="">Select a batch</option>{batches.filter(item => item.shed_id === spaceId).map(item => <option key={item.id} value={item.id}>{item.crop} - {item.variety} - {item.section} - {item.id.slice(0, 8)}{item.is_sample ? " (sample)" : ""}</option>)}</select></label></div>{!spaces.length && <p className="mt-3 text-sm text-slate-600">Add a growing space and batch on <Link className="text-green-800 underline" href="/seedlings">Seedling batches</Link> first.</p>}{spaceId && !batches.some(item => item.shed_id === spaceId) && <p className="mt-3 text-sm text-slate-600">No batches are recorded in this space.</p>}</section>
    {!batch ? <div className="rounded-xl border border-dashed bg-white p-8 text-center text-sm text-slate-500">Select a growing space and batch to see its recorded progress and estimate.</div> : <><section><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-xl font-bold">{batch.crop} - {batch.variety}</h2><p className="mt-1 break-all text-xs text-slate-500">Batch {batch.id} - {batch.section} - {batch.status === "closed" ? "Archived" : "Active"}{batch.is_sample ? " - Sample data" : ""}</p></div><Link href="/seedlings" className="text-sm font-medium text-green-800 underline">Update batch</Link></div></section>
    <div className="grid gap-3 sm:grid-cols-3">{card("Days since sowing", metrics.age == null ? "Not available" : metrics.age < 0 ? "Not yet sown" : `${metrics.age} days`, `Sowing date: ${batch.sowing_date || "Not recorded"}`, CalendarDays)}{card("Recorded germination", metrics.germination == null ? "Not available" : `${metrics.germination.toFixed(1)}%`, `${batch.germinated_count.toLocaleString()} of ${batch.seed_quantity.toLocaleString()} seeds recorded as germinated`, Sprout)}{card("Target ready date", !batch.expected_ready_date ? "Not recorded" : metrics.invalidWindow ? "Check date" : metrics.daysToReady === 0 ? "Today" : metrics.daysToReady > 0 ? `In ${metrics.daysToReady} days` : `${Math.abs(metrics.daysToReady)} days past`, batch.expected_ready_date ? `Nursery date: ${batch.expected_ready_date}` : "Add an expected-ready date in the batch.", TrendingUp)}</div>

    {prediction && <section className="rounded-xl border border-[#b9dcc2] bg-[#f2f8f3] p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="h-5 w-5 text-[#0A5030]"/>
          <h3 className="font-semibold text-[#17251D]">Ready-Date Estimate (Advisory Estimate Only)</h3>
        </div>
        <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold capitalize text-[#0A5030]">History indicator: {prediction.confidence_level}</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg bg-white p-3">
          <p className="text-xs text-slate-500">Estimated Ready Date</p>
          <p className="mt-1 text-lg font-bold text-[#0A5030]">{prediction.predicted_ready_date}</p>
        </div>
        <div className="rounded-lg bg-white p-3">
          <p className="text-xs text-slate-500">Estimated Date Range</p>
          <p className="mt-1 text-sm font-semibold text-[#17251D]">{prediction.range_start} to {prediction.range_end}</p>
        </div>
        <div className="rounded-lg bg-white p-3">
          <p className="text-xs text-slate-500">Estimated Remaining Days</p>
          <p className="mt-1 text-lg font-bold text-[#17251D]">{prediction.remaining_days_estimate} day(s)</p>
        </div>
      </div>
      <ul className="list-disc space-y-1 pl-5 text-xs text-slate-700">{prediction.factors?.map((f, i) => <li key={i}>{f}</li>)}</ul>
      {prediction.feature_contributions?.length > 0 && (
        <div className="space-y-1.5 rounded-lg bg-white p-3">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#0A5030]">
            Model Attributions ({prediction.model_version || "horti-quantile"} · {prediction.cold_start_mode ? "Hybrid Cold-Start" : "Trained Regression"})
          </p>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {prediction.feature_contributions.map((c, idx) => (
              <div key={idx} className="flex items-center justify-between rounded border border-[#E2E8E3] px-2.5 py-1 text-xs">
                <span className="text-[#17251D]">{c.feature}</span>
                <span className="font-semibold text-[#0A5030]">{c.impact_days >= 0 ? `+${c.impact_days}` : c.impact_days} d</span>
              </div>
            ))}
          </div>
        </div>
      )}
      <p className="text-xs text-slate-700">The history indicator is based on the number of past batches used, not measured prediction accuracy. The date range is an estimate, not a statistically validated confidence interval.</p>
      <p className="text-xs text-amber-900">{prediction.disclaimer}</p>
    </section>}

    <section className="rounded-xl border bg-white p-5"><h3 className="font-semibold">Expected timeline</h3><p className="mt-1 text-sm text-slate-600">Recorded stage: <strong>{batch.growth_stage}</strong>. Current plants: <strong>{batch.plant_count.toLocaleString()}</strong>.{batch.tray_count ? ` Trays: ${batch.tray_count}.` : " Tray count not recorded."}</p>{metrics.progress != null ? <><div className="mt-4 h-3 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-label="Time elapsed between sowing and expected ready date" aria-valuenow={metrics.progress} aria-valuemin={0} aria-valuemax={100}><div className="h-full bg-green-700" style={{ width: `${metrics.progress}%` }}/></div><div className="mt-2 flex justify-between text-xs text-slate-500"><span>Sown {batch.sowing_date}</span><span>Expected {batch.expected_ready_date}</span></div><p className="mt-3 text-xs text-slate-500">{metrics.progress}% of the planned time has elapsed. This is calendar progress, not a guarantee of plant readiness.</p></> : <p className="mt-3 text-sm text-amber-800">{metrics.invalidWindow ? "The expected-ready date must be after the sowing date to show a timeline." : "Add a valid expected-ready date to show the planned timeline."}</p>}</section>
    <section className="rounded-xl border bg-white p-5"><h3 className="font-semibold">Recorded batch history</h3><p className="mt-1 text-sm text-slate-500">Counts saved when the batch was updated. Changes can include corrections, sales or dispatches.</p>{historyLoading ? <p className="mt-4 text-sm text-slate-500">Loading history...</p> : historyError ? <p role="alert" className="mt-4 text-sm text-red-700">{historyError}</p> : !history.length ? <p className="mt-4 text-sm text-slate-500">No batch history is available yet.</p> : <><div className="mt-4 h-72"><ResponsiveContainer width="100%" height="100%"><LineChart data={history}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="changedAt" tickFormatter={value => new Date(value).toLocaleDateString()} fontSize={11}/><YAxis allowDecimals={false} fontSize={11}/><Tooltip labelFormatter={value => new Date(value).toLocaleString()}/><Legend/><Line type="linear" dataKey="germinated" name="Germinated" stroke="#9a6700" strokeWidth={2} dot/><Line type="linear" dataKey="plants" name="Current plants" stroke="#0A5030" strokeWidth={2} dot/></LineChart></ResponsiveContainer></div><ul className="mt-4 max-h-48 space-y-2 overflow-auto text-xs text-slate-600">{history.slice().reverse().map(item => <li key={item.id}>{new Date(item.changedAt).toLocaleString()} - {item.germinated.toLocaleString()} germinated - {item.plants.toLocaleString()} plants{item.order ? " - order fulfilled" : ""}</li>)}</ul></>}</section>

    <section className="rounded-xl border bg-white p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold"><History size={17} className="text-green-800"/> Saved quality assessments &amp; sample trend</h3>
        <Link href="/ai/quality" className="text-xs font-medium text-[#0A5030] underline">Assess another tray →</Link>
      </div>
      {!assessments.length ? <p className="text-sm text-slate-500">No saved quality assessments for this batch yet.</p> : <>
        <div className="h-56 w-full"><ResponsiveContainer width="100%" height="100%"><LineChart data={qualityTrend}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="date" fontSize={11}/><YAxis fontSize={11}/><Tooltip/><Legend/><Line type="monotone" dataKey="heightCm" name="Height (cm)" stroke="#0A5030" strokeWidth={2} connectNulls/><Line type="monotone" dataKey="leafCount" name="True leaves" stroke="#9a6700" strokeWidth={2} connectNulls/></LineChart></ResponsiveContainer></div>
        <div className="grid gap-3 md:grid-cols-2">
          {assessments.slice(0, 4).map(a => <div key={a.id} className="rounded-lg border bg-[#F7F9F7] p-3 text-xs"><strong className="text-[#17251D]">{a.assessment?.title || "Quality review"}</strong><p className="mt-1 text-slate-600">{a.created_at ? new Date(a.created_at).toLocaleString() : ""}{a.tray_number ? ` · Tray ${a.tray_number}` : ""}</p><p className="mt-1 text-slate-700">{a.assessment?.assessment}</p></div>)}
        </div>
      </>}
    </section></>}
  </div>;
}
