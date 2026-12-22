"use client";
import { useMemo, useState } from "react";
import { CheckCircle2, ClipboardCheck, Download, ExternalLink, Landmark, Search, Sprout } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/features/auth/auth-context";
import { schemes, SCHEMES_REVIEWED, getSchemeApplication } from "@/features/nursery/government-schemes";
import { apiClient } from "@/lib/api-client";
import { triggerPdfDownload } from "@/lib/pdf-download";

const categories = ["All topics", ...new Set(schemes.map((scheme) => scheme.category))];

export default function SchemesPage() {
  const { isAuthenticated } = useAuth();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All topics");
  const [region, setRegion] = useState("all");
  const [evalData, setEvalData] = useState(null);
  const [apps, setApps] = useState([]);
  const [evalBusy, setEvalBusy] = useState(false);
  const [schemeName, setSchemeName] = useState("MIDH Protected Nursery Subsidy");
  const [refNo, setRefNo] = useState("");
  const [deadline, setDeadline] = useState("");
  const [trackerErr, setTrackerErr] = useState("");

  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return schemes.filter(
      (item) =>
        (category === "All topics" || item.category === category) &&
        (region === "all" || item.region === "All India" || item.region === region) &&
        `${item.name} ${item.category} ${item.region} ${item.description} ${item.keywords}`.toLocaleLowerCase().includes(query)
    );
  }, [search, category, region]);

  const runEligibility = async () => {
    setEvalBusy(true);
    setTrackerErr("");
    try {
      const [ev, list] = await Promise.all([
        apiClient.evaluateSchemes(),
        apiClient.listSchemeApplications().catch(() => []),
      ]);
      setEvalData(ev);
      setApps(Array.isArray(list) ? list : []);
    } catch (err) {
      setTrackerErr(err?.message || "Could not evaluate horticulture scheme eligibility.");
    } finally {
      setEvalBusy(false);
    }
  };

  const trackApplication = async (e) => {
    e.preventDefault();
    if (!refNo.trim()) return;
    setTrackerErr("");
    try {
      const created = await apiClient.createSchemeApplication({
        scheme_id: "midh",
        scheme_name: schemeName.trim(),
        reference_number: refNo.trim(),
        deadline_date: deadline || null,
      });
      setApps((prev) => [created, ...prev]);
      setRefNo("");
    } catch (err) {
      setTrackerErr(err?.message || "Could not record scheme application.");
    }
  };

  const markStatus = async (appId, status) => {
    try {
      const updated = await apiClient.updateSchemeApplication(appId, status);
      setApps((prev) => prev.map((a) => (a.id === appId ? updated : a)));
    } catch (err) {
      setTrackerErr(err?.message || "Could not update status.");
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Horticulture Schemes, Eligibility & Application Tracker"
        description="Check MIDH, NHB nursery accreditation & PMKSY eligibility from your live spaces/lands, generate readiness packets, and track application deadlines."
        breadcrumbs={[{ label: "Nursery", href: "/nursery" }, { label: "Schemes" }]}
        actions={
          isAuthenticated && (
            <Button type="button" onClick={() => void runEligibility()} disabled={evalBusy}>
              <ClipboardCheck className="h-4 w-4" />
              {evalBusy ? "Checking eligibility..." : "Check My Eligibility & Applications"}
            </Button>
          )
        }
      />

      {trackerErr && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{trackerErr}</p>}

      {evalData && (
        <section className="grid gap-4 lg:grid-cols-2">
          <Card className="border-[#b9dcc2] bg-[#f2f8f3]">
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
              <div>
                <CardTitle className="text-base">Live Profile Readiness Assessment ({evalData.state})</CardTitle>
                <CardDescription>{evalData.readiness_statement}</CardDescription>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void apiClient.downloadSchemeReadinessPdfBlob().then((b) => triggerPdfDownload(b, "horticulture-scheme-readiness.pdf")).catch((err) => setTrackerErr(err?.message || "PDF download failed."))}
              >
                <Download className="h-4 w-4" />
                Readiness PDF
              </Button>
            </CardHeader>
            <CardContent className="space-y-3">
              {evalData.eligible_schemes?.map((es) => (
                <div key={es.scheme_id} className="rounded-lg border border-[#E2E8E3] bg-white p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-[#17251D]">{es.name}</strong>
                    <StatusBadge label={es.eligible ? "Eligible Signal" : "Check Criteria"} tone={es.eligible ? "success" : "warning"} />
                  </div>
                  <p className="text-[#405349]">{es.reason}</p>
                  <p className="text-[#64748B]">Checklist: {es.documents_needed?.join(" · ")}</p>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Track Official Portal Applications</CardTitle>
              <CardDescription>Save submitted portal IDs and trigger deadline alerts cleanly.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <form onSubmit={trackApplication} className="grid gap-2 sm:grid-cols-2">
                <Input value={schemeName} onChange={(e) => setSchemeName(e.target.value)} placeholder="Scheme name" required />
                <Input value={refNo} onChange={(e) => setRefNo(e.target.value)} placeholder="Application / Ref #" required />
                <Input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
                <Button type="submit" size="sm">Track Application</Button>
              </form>
              <div className="space-y-2">
                {apps.map((a) => (
                  <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5 text-xs">
                    <div>
                      <p className="font-semibold text-[#17251D]">{a.scheme_name} · #{a.reference_number}</p>
                      <p className="text-[#64748B]">{a.deadline_date ? `Deadline ${a.deadline_date}` : "No deadline set"}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge label={a.status} tone={a.status === "approved" ? "success" : "info"} />
                      {a.status !== "approved" && (
                        <Button size="sm" variant="outline" onClick={() => void markStatus(a.id, "approved")}>
                          <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </section>
      )}

      <div className="rounded-xl border border-[#cbded0] bg-[#f2f8f3] p-4 text-sm text-[#405349]">
        <strong>Check before applying.</strong> This is a curated guide, not a complete or live list. Eligibility, funding, deadlines and application windows can change. Confirm current rules with the official authority. Sources reviewed {SCHEMES_REVIEWED}.
      </div>

      <section className="rounded-xl border bg-white p-5">
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_220px_220px]">
          <label className="relative block text-sm font-medium">
            Search schemes
            <Search size={17} className="pointer-events-none absolute left-3 top-[34px] text-slate-400" />
            <input className="mt-1 w-full rounded-lg border py-2 pl-10 pr-3 text-sm" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nursery, irrigation, subsidy..." />
          </label>
          <label className="text-sm font-medium">
            Topic
            <select className="mt-1 w-full rounded-lg border bg-white px-3 py-2 text-sm" value={category} onChange={(e) => setCategory(e.target.value)}>
              {categories.map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium">
            Location
            <select className="mt-1 w-full rounded-lg border bg-white px-3 py-2 text-sm" value={region} onChange={(e) => setRegion(e.target.value)}>
              <option value="all">All listed locations</option>
              <option value="Telangana">Telangana + central schemes</option>
              <option value="other">Other state / UT + central schemes</option>
            </select>
          </label>
        </div>
        <p aria-live="polite" className="mt-3 text-xs text-slate-500">
          {filtered.length} {filtered.length === 1 ? "programme" : "programmes"} shown{region === "other" ? ". State-specific listings for other states are not yet included." : ""}
        </p>
      </section>

      {filtered.length ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {filtered.map((item) => (
            <article key={item.id} className="flex flex-col rounded-xl border bg-white p-5">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-full bg-[#eaf5ec] px-2.5 py-1 font-medium text-[#0A5030]">{item.category}</span>
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-600">{item.region}</span>
              </div>
              <h2 className="mt-3 flex items-start gap-2 text-lg font-semibold text-[#17251d]">
                <Landmark size={18} className="mt-1 shrink-0 text-green-800" />
                {item.name}
              </h2>
              <p className="mt-1 text-xs text-slate-500">{item.agency}</p>
              <p className="mt-3 text-sm leading-6 text-slate-700">{item.description}</p>
              <dl className="mt-3 space-y-3 text-sm">
                <div><dt className="font-semibold text-slate-800">Who may qualify</dt><dd className="mt-1 text-slate-600">{item.eligibility}</dd></div>
                <div><dt className="font-semibold text-slate-800">Support</dt><dd className="mt-1 text-slate-600">{item.benefit}</dd></div>
                <div><dt className="font-semibold text-slate-800">Next step</dt><dd className="mt-1 text-slate-600">{item.action}</dd></div>
              </dl>
              <div className="mt-5 border-t pt-4">
                <a href={getSchemeApplication(item.id).url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-lg bg-[#0A5030] px-4 py-2 text-sm font-semibold text-white hover:bg-green-900">
                  {getSchemeApplication(item.id).label}
                  <ExternalLink size={15} />
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
                <p className="mt-2 text-xs leading-5 text-slate-500">{getSchemeApplication(item.id).note}</p>
              </div>
              <a href={item.url} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-2 self-start text-sm font-semibold text-[#0A5030] underline">
                {item.linkLabel}
                <ExternalLink size={15} />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </article>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed bg-white p-8 text-center">
          <Sprout className="mx-auto text-green-800" />
          <p className="mt-2 font-medium">No matching programmes</p>
          <p className="mt-1 text-sm text-slate-500">Try another search or topic.</p>
        </div>
      )}
    </div>
  );
}
