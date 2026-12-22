"use client";
import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Download, FileSpreadsheet, FileText, Landmark, Leaf, PackageCheck, ShieldCheck, Sprout } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { useAuth } from "@/features/auth/auth-context";
import { csvFilename, downloadCsv, recordsToCsv } from "@/features/nursery/report-csv";
import { apiClient } from "@/lib/api-client";
import { triggerPdfDownload } from "@/lib/pdf-download";

const reports = [
  { id: "nursery", title: "Complete nursery data", description: "Current nursery profile, growing spaces, batches, seed lots, listings, orders, issues, map and irrigation plans in one CSV.", file: "complete-nursery" },
  { id: "spaces", title: "Growing spaces", description: "Polyhouses, sheds, sections, capacity and recorded occupancy.", file: "growing-spaces" },
  { id: "batches", title: "Seedling batches and trays", description: "Crop, variety, dates, plant counts, tray counts and growing stage.", file: "seedling-batches" },
  { id: "seeds", title: "Seed lots", description: "Seed inventory, quantity, supplier, expiry and recorded quality details.", file: "seed-lots" },
  { id: "orders", title: "Nursery and marketplace orders", description: "Manual nursery orders and marketplace requests with their recorded status.", file: "nursery-orders" },
  { id: "listings", title: "Marketplace listings", description: "Your published and hidden listings, prices and contact details.", file: "marketplace-listings" },
  { id: "issues", title: "Nursery issues", description: "Recorded issues, assigned person and status.", file: "nursery-issues" },
];
const dateSuffix = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export default function ReportsPage() {
  const { isAuthenticated, isLoading, role } = useAuth();
  const [busy, setBusy] = useState(""), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [names, setNames] = useState({});
  const [batches, setBatches] = useState([]), [selectedBatchId, setSelectedBatchId] = useState("");
  const [carbonSummary, setCarbonSummary] = useState(null);

  useEffect(() => {
    if (!isAuthenticated || role !== "nursery") return;
    apiClient.listNurseryBatches().then((b) => {
      const live = (Array.isArray(b) ? b : []).filter((x) => !x.is_sample);
      setBatches(live);
      if (live[0]?.id) setSelectedBatchId(live[0].id);
    }).catch(() => {});
    apiClient.getCarbonEstimate().then(setCarbonSummary).catch(() => {});
  }, [isAuthenticated, role]);

  async function generate(report) {
    setBusy(report.id); setError(""); setNotice("");
    try {
      const needs = (...ids) => ids.includes(report.id) || report.id === "nursery";
      const jobs = [];
      const add = (type, promise) => jobs.push(promise.then(records => ({ type, records: Array.isArray(records) ? records : records ? [records] : [] })));
      if (report.id === "nursery") add("nursery_profile", apiClient.getMyProfile());
      if (needs("spaces")) add("growing_space", apiClient.listNurserySheds());
      if (needs("batches")) add("seedling_batch", apiClient.listNurseryBatches());
      if (needs("seeds")) add("seed_lot", apiClient.listSeedLots());
      if (needs("orders")) { add("nursery_order", apiClient.listNurseryOrders()); add("marketplace_order", apiClient.listMarketplaceOrders()); }
      if (needs("listings")) add("marketplace_listing", apiClient.listMyListings());
      if (needs("issues")) add("nursery_issue", apiClient.listNurseryIssues());
      if (report.id === "nursery") add("nursery_map", apiClient.getNurseryLayout());
      const groups = await Promise.all(jobs);
      if (report.id === "nursery") {
        const spaces = groups.find(group => group.type === "growing_space")?.records || [];
        const plans = await Promise.all(spaces.map(async space => ({ space_id: space.id, space_name: space.name, ...(await apiClient.getIrrigationPlan(space.id)) })));
        groups.push({ type: "irrigation_plan", records: plans });
      }
      const filename = csvFilename(names[report.id], `${report.file}-${dateSuffix()}`);
      downloadCsv(recordsToCsv(groups), filename);
      setNotice(`${filename} downloaded with ${groups.reduce((sum, group) => sum + group.records.length, 0)} records.`);
    } catch (err) { setError(err.message || "Could not load the nursery data. Please try again."); }
    finally { setBusy(""); }
  }

  async function downloadNamedPdf(key, fetcher, filename, okText) {
    setBusy(key); setError(""); setNotice("");
    try {
      const blob = await fetcher();
      triggerPdfDownload(blob, filename);
      setNotice(okText);
    } catch (err) {
      setError(err.message || "Could not generate branded PDF.");
    } finally {
      setBusy("");
    }
  }

  async function downloadAllPdfs() {
    setBusy("all-pdfs"); setError(""); setNotice("");
    try {
      const stamp = dateSuffix();
      const tasks = [
        apiClient.downloadNurserySummaryPdfBlob().then((b) => triggerPdfDownload(b, `nursery-portfolio-${stamp}.pdf`)),
        apiClient.downloadCarbonEstimatePdfBlob().then((b) => triggerPdfDownload(b, `carbon-sequestration-estimate-${stamp}.pdf`)),
        apiClient.downloadSchemeReadinessPdfBlob().then((b) => triggerPdfDownload(b, `horticulture-scheme-readiness-${stamp}.pdf`)),
      ];
      if (selectedBatchId) {
        tasks.push(
          apiClient.downloadBatchTraceabilityPdfBlob(selectedBatchId).then((b) => triggerPdfDownload(b, `traceability-${selectedBatchId.slice(0, 12)}.pdf`))
        );
      }
      await Promise.all(tasks);
      setNotice(`Downloaded ${tasks.length} branded KrishiNest AI PDF documents.`);
    } catch (err) {
      setError(err.message || "Could not download all PDFs.");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="space-y-6 pb-10">
      <PageHeader
        title="Branded PDF Suite, Traceability & CSV Reports"
        description="Download logo-branded KrishiNest AI PDF documents alongside audit-ready operational CSV exports."
        breadcrumbs={[{ label: "Home", href: "/" }, { label: "Reports & PDFs" }]}
      />

      {isLoading ? (
        <p className="text-sm text-slate-500">Checking your account...</p>
      ) : !isAuthenticated ? (
        <div className="rounded-xl border bg-white p-6">
          <p>Sign in as a nursery owner to download your branded PDFs and operational CSVs.</p>
          <Link href="/login" className="mt-3 inline-block text-sm font-semibold text-green-800 underline">Sign in</Link>
        </div>
      ) : role !== "nursery" ? (
        <div className="rounded-xl border bg-white p-6 text-sm text-slate-600">
          Branded nursery reports are available to nursery owner accounts. Farmers can download Request Invoices, Passport PDFs, Fertigation Schedules, and Scheme Readiness PDFs directly from Orders, Passports, Fertigation, and Schemes.
        </div>
      ) : (
        <>
          {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">Download failed: {error}</p>}
          {notice && <p role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

          <section className="rounded-2xl border border-[#0A5030]/20 bg-gradient-to-r from-[#0A5030] via-[#0e5f3a] to-[#145c36] p-5 text-white shadow-sm sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-4">
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-white p-1.5 shadow-sm">
                  <Image src="/icons/icon-192.png" alt="KrishiNest AI Logo" width={48} height={48} className="rounded-lg object-contain" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-[#DCEEE3] px-2.5 py-0.5 text-[11px] font-bold text-[#0A5030]">KrishiNest AI Official PDFs</span>
                    <span className="text-xs text-[#C6E8D1]">Logo Header · Unicode Support · Audit Timestamp</span>
                  </div>
                  <h2 className="mt-1.5 text-lg font-bold">Executive PDF Document Suite</h2>
                  <p className="mt-0.5 text-xs text-[#DCEEE3]">
                    Includes Nursery Portfolio, Batch Traceability &amp; Merkle Proof, Carbon Sequestration Estimate, and Scheme Readiness.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void downloadAllPdfs()}
                disabled={Boolean(busy)}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-bold text-[#0A5030] shadow-sm transition hover:bg-[#EAF5EC] disabled:opacity-50"
              >
                <PackageCheck size={17} />
                {busy === "all-pdfs" ? "Bundling PDFs..." : "Download All PDFs"}
              </button>
            </div>
          </section>

          <div className="grid gap-4 md:grid-cols-2">
            <section className="flex flex-col justify-between rounded-2xl border border-[#b9dcc2] bg-white p-5 shadow-sm space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#eaf5ec] text-[#0A5030]"><ShieldCheck size={22} /></div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="font-semibold text-[#17251D]">Complete Nursery Portfolio PDF</h2>
                    <span className="rounded-full bg-[#EAF5EC] px-2 py-0.5 text-[10px] font-semibold text-[#0A5030]">Logo PDF</span>
                  </div>
                  <p className="mt-1 text-xs leading-5 text-slate-600">Summary of verified profile, spaces capacity, active batches, seed inventory alerts, and dispatch volume.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void downloadNamedPdf("summary-pdf", apiClient.downloadNurserySummaryPdfBlob, `nursery-portfolio-${dateSuffix()}.pdf`, "Nursery Portfolio PDF downloaded.")}
                disabled={Boolean(busy)}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#0A5030] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#083e25] disabled:opacity-50"
              >
                <Download size={16} />{busy === "summary-pdf" ? "Generating PDF..." : "Download Portfolio PDF"}
              </button>
            </section>

            <section className="flex flex-col justify-between rounded-2xl border border-[#b9dcc2] bg-white p-5 shadow-sm space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#eaf5ec] text-[#0A5030]"><FileText size={22} /></div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h2 className="font-semibold text-[#17251D]">Seed-to-Sale Traceability PDF</h2>
                    <span className="rounded-full bg-[#EAF5EC] px-2 py-0.5 text-[10px] font-semibold text-[#0A5030]">Logo PDF</span>
                  </div>
                  <p className="mt-1 text-xs leading-5 text-slate-600">Seed lot provenance, SHA-256 history table, Plant Passport token, and on-chain Merkle proof.</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <select className="min-w-[180px] flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" value={selectedBatchId} onChange={(e) => setSelectedBatchId(e.target.value)}>
                  {batches.length ? batches.map((b) => <option key={b.id} value={b.id}>{b.crop} · {b.variety} ({b.id.slice(0, 8)})</option>) : <option value="">No live batches recorded</option>}
                </select>
                <button
                  type="button"
                  onClick={() => void downloadNamedPdf("trace-pdf", () => apiClient.downloadBatchTraceabilityPdfBlob(selectedBatchId), `traceability-${selectedBatchId.slice(0, 12)}.pdf`, "Seed-to-sale traceability PDF downloaded.")}
                  disabled={!selectedBatchId || Boolean(busy)}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#0A5030] px-4 py-2 text-sm font-semibold text-white hover:bg-[#083e25] disabled:opacity-50"
                >
                  <Download size={16} />{busy === "trace-pdf" ? "Generating..." : "Traceability PDF"}
                </button>
              </div>
            </section>

            <section className="flex flex-col justify-between rounded-2xl border border-[#b9dcc2] bg-white p-5 shadow-sm space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#eaf5ec] text-[#0A5030]"><Leaf size={22} /></div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="font-semibold text-[#17251D]">Carbon Sequestration Estimate PDF</h2>
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">Estimate PDF</span>
                  </div>
                  <p className="mt-1 text-xs leading-5 text-slate-600">
                    {carbonSummary ? `${carbonSummary.total_dispatched_plants.toLocaleString()} dispatched plants · Est. ${carbonSummary.estimated_annual_kg_co2.toLocaleString()} kg CO2/yr (${carbonSummary.estimated_10yr_tonnes_co2} t / 10 yr)` : "ICFRE/IPCC species sequestration breakdown across delivered plants."}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void downloadNamedPdf("carbon-pdf", apiClient.downloadCarbonEstimatePdfBlob, `carbon-sequestration-estimate-${dateSuffix()}.pdf`, "Carbon sequestration estimate PDF downloaded.")}
                disabled={Boolean(busy)}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#0A5030] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#083e25] disabled:opacity-50"
              >
                <Download size={16} />{busy === "carbon-pdf" ? "Generating PDF..." : "Download Carbon Estimate PDF"}
              </button>
            </section>

            <section className="flex flex-col justify-between rounded-2xl border border-[#b9dcc2] bg-white p-5 shadow-sm space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#eaf5ec] text-[#0A5030]"><Landmark size={22} /></div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="font-semibold text-[#17251D]">Horticulture Scheme Readiness PDF</h2>
                    <span className="rounded-full bg-[#EAF5EC] px-2 py-0.5 text-[10px] font-semibold text-[#0A5030]">Logo PDF</span>
                  </div>
                  <p className="mt-1 text-xs leading-5 text-slate-600">Official capacity statement, MIDH/NHB/PMKSY document checklist, and tracked subsidy applications.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void downloadNamedPdf("scheme-pdf", apiClient.downloadSchemeReadinessPdfBlob, `horticulture-scheme-readiness-${dateSuffix()}.pdf`, "Scheme Readiness Statement PDF downloaded.")}
                disabled={Boolean(busy)}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#0A5030] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#083e25] disabled:opacity-50"
              >
                <Download size={16} />{busy === "scheme-pdf" ? "Generating PDF..." : "Download Scheme Readiness PDF"}
              </button>
            </section>
          </div>

          <div className="pt-2">
            <h2 className="mb-3 text-base font-semibold text-[#17251D]">Operational CSV Exports</h2>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {reports.map((report, index) => (
                <section key={report.id} className={`flex flex-col rounded-2xl border bg-white p-5 ${index === 0 ? "border-[#a8d1b1] shadow-sm md:col-span-2 xl:col-span-3" : "border-[#e0e9e1]"}`}>
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#edf7ee] text-green-800">{index === 0 ? <Sprout size={20} /> : <FileSpreadsheet size={20} />}</div>
                    <div>
                      <h3 className="font-semibold text-[#1b3e29]">{report.title}</h3>
                      <p className="mt-1 text-sm leading-6 text-slate-500">{report.description}</p>
                    </div>
                  </div>
                  <div className="mt-4 flex flex-1 flex-wrap items-end gap-3">
                    <label className="min-w-[180px] flex-1 text-xs font-medium text-slate-600">
                      File name (optional)
                      <input className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" value={names[report.id] || ""} onChange={e => setNames(current => ({ ...current, [report.id]: e.target.value }))} maxLength={100} placeholder={`${report.file}-${dateSuffix()}.csv`} />
                    </label>
                    <button type="button" onClick={() => void generate(report)} disabled={Boolean(busy)} className="inline-flex items-center gap-2 rounded-lg bg-[#145c36] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0e4829] disabled:opacity-50">
                      <Download size={16} />{busy === report.id ? "Preparing..." : "Download CSV"}
                    </button>
                  </div>
                </section>
              ))}
            </div>
          </div>

          <p className="text-xs leading-5 text-slate-500">Order and profile exports may contain personal contact details. Keep downloaded files private. Cells beginning with spreadsheet formula characters are escaped for safe viewing.</p>
        </>
      )}
    </div>
  );
}
