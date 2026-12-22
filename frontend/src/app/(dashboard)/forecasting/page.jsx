"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BarChart3, CalendarRange, Package, Sprout, TrendingUp } from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from "recharts";
import { PageHeader } from "@/components/shared/page-header";
import { useAuth } from "@/features/auth/auth-context";
import { apiClient } from "@/lib/api-client";
import { calculateMultiSeasonDemand } from "@/features/nursery/demand-forecast";

export default function ForecastingPage() {
  const { isAuthenticated, isLoading, role } = useAuth();
  const [batches, setBatches] = useState([]), [orders, setOrders] = useState([]), [mpOrders, setMpOrders] = useState([]), [mlForecast, setMlForecast] = useState(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState(""), [loadedAt, setLoadedAt] = useState(null);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const [b, o, mo, ml] = await Promise.all([
        apiClient.listNurseryBatches(),
        apiClient.listNurseryOrders(),
        apiClient.listMarketplaceOrders().catch(() => []),
        apiClient.getMlDemandForecast(true).catch(() => null),
      ]);
      setBatches(b);
      setOrders(o);
      setMpOrders(Array.isArray(mo) ? mo : []);
      setMlForecast(ml);
      setLoadedAt(Date.now());
    } catch (err) {
      setError(err.message || "Could not load nursery records.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isLoading) return;
    if (!isAuthenticated || role !== "nursery") { setLoading(false); return; }
    void load();
  }, [isLoading, isAuthenticated, role, load]);

  const data = useMemo(() => calculateMultiSeasonDemand(batches, orders, mpOrders, loadedAt || Date.now()), [batches, orders, mpOrders, loadedAt]);

  if (isLoading || loading) return <p>Loading nursery demand records...</p>;
  if (!isAuthenticated || role !== "nursery") return <div className="rounded-xl border bg-white p-6"><h1 className="font-semibold">Nursery owner sign-in required</h1><p className="mt-2 text-sm text-slate-600">Sign in to view your nursery demand records.</p><Link href="/login" className="mt-3 inline-block text-sm text-green-800 underline">Sign in</Link></div>;
  const card = (label, number, hint, Icon) => <div className="rounded-xl border bg-white p-4"><div className="flex justify-between text-sm text-slate-500">{label}<Icon size={18} className="text-green-800"/></div><p className="mt-2 text-2xl font-bold text-[#0A5030]">{number}</p><p className="mt-1 text-xs text-slate-500">{hint}</p></div>;

  return <div className="space-y-6">
    <PageHeader title="Multi-season demand & sowing planning" description="Year-over-year order history across Kharif, Rabi, and Zaid seasons with crop lead-time sowing targets." breadcrumbs={[{ label: "Nursery", href: "/nursery" }, { label: "Demand planning" }]} actions={<button type="button" onClick={() => void load()} className="rounded-lg border bg-white px-3 py-2 text-sm text-green-800">Refresh records</button>}/>
    {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p> : <>
      <p className="text-xs text-slate-500">Nursery &amp; marketplace records loaded {new Date(loadedAt).toLocaleString()}. Sample batches are excluded. All quantities are individual plants.</p>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {card("Active plants", data.activePlants.toLocaleString(), `${data.readyPlants.toLocaleString()} recorded in ready-stage batches`, Sprout)}
        {card("Pending orders", data.pendingPlants.toLocaleString(), "Plants requested in unfulfilled orders", Package)}
        {card("All-time fulfilled", data.totalHistoricalFulfilled.toLocaleString(), `${data.recentFulfilled.toLocaleString()} in last 90 days`, BarChart3)}
        {card("Next 30 days baseline", data.estimate == null ? "Not enough history" : data.estimate.toLocaleString(), data.estimate == null ? "Requires at least 90 days of order history and 2 recent fulfilled orders" : "Simple average of the last three 30-day periods", TrendingUp)}
      </div>

      <section className="rounded-xl border bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold flex items-center gap-2"><CalendarRange size={18} className="text-[#0A5030]"/> Year-over-Year Monthly Demand ({data.priorYear} vs {data.currentYear})</h2>
            <p className="mt-1 text-sm text-slate-500">Combines all fulfilled nursery orders and delivered marketplace orders by month.</p>
          </div>
        </div>
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.monthlyComparison}>
              <CartesianGrid strokeDasharray="3 3"/>
              <XAxis dataKey="month" fontSize={11}/>
              <YAxis allowDecimals={false} fontSize={11}/>
              <Tooltip/>
              <Legend/>
              <Bar dataKey="priorYear" name={`${data.priorYear} Plants`} fill="#94a3b8" radius={[4,4,0,0]}/>
              <Bar dataKey="currentYear" name={`${data.currentYear} Plants`} fill="#0A5030" radius={[4,4,0,0]}/>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {data.seasonalSummary.map(s => (
            <div key={s.season} className="rounded-lg border border-[#E2E8E3] bg-[#F7F9F7] p-3 text-sm">
              <p className="font-semibold text-[#17251D]">{s.season}</p>
              <p className="mt-1 text-lg font-bold text-[#0A5030]">{s.total.toLocaleString()} plants</p>
              <p className="text-xs text-slate-600">{data.currentYear}: {s.currentYear.toLocaleString()} · {data.priorYear}: {s.priorYear.toLocaleString()}{s.yoyChangePct != null ? ` (${s.yoyChangePct >= 0 ? "+" : ""}${s.yoyChangePct}% YoY)` : ""}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-xl border bg-white p-5">
        <h2 className="font-semibold">Suggested Sowing Quantities for Upcoming Months (Lead-Time Adjusted)</h2>
        <p className="mt-1 text-sm text-slate-500">Compares historical demand for the upcoming 60-day seasonal window against active stock and crop nursery cycle duration.</p>
        {data.sowingSuggestions.length ? (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b text-xs text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Crop</th>
                  <th className="py-2 pr-4">Typical Lead Time</th>
                  <th className="py-2 pr-4">Upcoming Demand</th>
                  <th className="py-2 pr-4">Current Active</th>
                  <th className="py-2 pr-4">Suggested Sow Qty</th>
                  <th className="py-2">Target Sow Start</th>
                </tr>
              </thead>
              <tbody>
                {data.sowingSuggestions.map(row => (
                  <tr key={row.crop} className="border-b last:border-0">
                    <td className="py-2 pr-4 font-medium">{row.crop}</td>
                    <td className="py-2 pr-4">{row.leadDays} days</td>
                    <td className="py-2 pr-4">{row.projectedUpcomingDemand.toLocaleString()}</td>
                    <td className="py-2 pr-4">{row.currentActivePlants.toLocaleString()}</td>
                    <td className="py-2 pr-4 font-semibold text-[#0A5030]">{row.suggestedSowQuantity > 0 ? `${row.suggestedSowQuantity.toLocaleString()} plants` : "Covered"}</td>
                    <td className="py-2 text-xs text-slate-600">{row.suggestedSowQuantity > 0 ? row.suggestedSowStart : "Sufficient"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="mt-3 text-sm text-slate-500">Record active batches and fulfilled orders to unlock lead-time sowing suggestions.</p>}
      </section>

      <section className="rounded-xl border bg-white p-5"><h2 className="font-semibold">Fulfilled orders over the last 90 days</h2><p className="mt-1 text-sm text-slate-500">Counts use fulfillment dates, not order creation dates.</p>{data.fulfilledCount ? <div className="mt-4 h-64"><ResponsiveContainer width="100%" height="100%"><BarChart data={data.periods}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="label" fontSize={11}/><YAxis allowDecimals={false} fontSize={11}/><Tooltip/><Bar dataKey="plants" name="Plants fulfilled" fill="#0A5030" radius={[5,5,0,0]}/></BarChart></ResponsiveContainer></div> : <p className="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-500">No fulfilled orders were recorded in the last 90 days.</p>}</section>
      <section className="rounded-xl border bg-white p-5"><h2 className="font-semibold">Pending orders against their batches</h2><p className="mt-1 text-sm text-slate-500">Pending orders are compared with the current count of their linked batch.</p>{data.coverage.length ? <><p className="mt-3 text-sm">Combined quantity exceeding linked active batches: <strong className={data.shortage ? "text-amber-800" : "text-green-800"}>{data.shortage.toLocaleString()} plants</strong></p><div className="mt-3 overflow-x-auto"><table className="w-full text-left text-sm"><thead className="border-b text-xs text-slate-500"><tr><th className="py-2 pr-4">Batch</th><th className="py-2 pr-4">Pending</th><th className="py-2 pr-4">Active plants</th><th className="py-2">Uncovered</th></tr></thead><tbody>{data.coverage.map(row => <tr key={row.id} className="border-b last:border-0"><td className="py-2 pr-4">{row.batch ? `${row.batch.crop} - ${row.batch.variety} (${row.id.slice(0,8)})${row.batch.status === "closed" ? " - archived" : ""}` : `Batch ${row.id?.slice(0,8) || "unknown"} unavailable`}</td><td className="py-2 pr-4">{row.pending.toLocaleString()}</td><td className="py-2 pr-4">{row.available.toLocaleString()}</td><td className="py-2">{row.shortage.toLocaleString()}</td></tr>)}</tbody></table></div></> : <p className="mt-3 text-sm text-slate-500">No pending orders recorded.</p>}</section>

      {mlForecast && (
        <section className="rounded-xl border border-[#b9dcc2] bg-[#f2f8f3] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-semibold text-[#17251D]">ML 4-Week Weekly Demand Interval ({mlForecast.model_version})</h2>
              <p className="mt-1 text-xs text-slate-600">
                Seasonal exponential smoothing{mlForecast.pooled_cross_nursery_used ? " + anonymized cross-nursery seasonal curve" : ""}{mlForecast.mape_pct != null ? ` · Rolling MAPE: ${mlForecast.mape_pct}%` : ""}
              </p>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            {mlForecast.weekly_forecast?.map((wk) => (
              <div key={wk.week} className="rounded-lg border border-[#E2E8E3] bg-white p-3 text-sm">
                <p className="text-xs text-slate-500">{wk.week} ({wk.week_start})</p>
                <p className="mt-1 text-xl font-bold text-[#0A5030]">{wk.expected_plants.toLocaleString()}</p>
                <p className="text-xs text-slate-500">Interval: {wk.lower_bound} - {wk.upper_bound}</p>
              </div>
            ))}
          </div>
          {mlForecast.sowing_recommendations?.length > 0 && (
            <div className="rounded-lg bg-white p-3 text-xs space-y-1">
              <p className="font-semibold text-[#17251D]">98-Cell Tray Sowing Targets (4-Week Horizon)</p>
              <div className="flex flex-wrap gap-2 pt-1">
                {mlForecast.sowing_recommendations.slice(0, 5).map((r) => (
                  <span key={r.crop} className="rounded-full border border-[#cbd5ce] bg-[#f7faf7] px-2.5 py-1 text-[#0A5030]">
                    {r.crop}: {r.recommended_trays_98cell > 0 ? `Sow ${r.recommended_trays_98cell} trays by ${r.target_sow_by}` : "Stock sufficient"}
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>
      )}
    </>}
  </div>;
}
