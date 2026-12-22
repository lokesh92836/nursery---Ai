"use client";
import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FlaskConical, CheckCircle2, AlertTriangle, BookmarkPlus, Trash2, Download } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { FileUploader } from "@/components/shared/file-uploader";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/features/auth/auth-context";
import { apiClient } from "@/lib/api-client";
import { QUERY_KEYS, invalidateDomainQueries } from "@/lib/domain-queries";
import { triggerPdfDownload } from "@/lib/pdf-download";

const CROPS = ["Tomato", "Chilli", "Brinjal", "Capsicum", "Cucumber", "Watermelon", "Cauliflower", "Cabbage", "Onion", "Marigold", "Papaya", "Mango", "Guava"];

export default function FertilizersPage() {
  const { isAuthenticated, role, isLoading } = useAuth();
  const queryClient = useQueryClient();

  const [mode, setMode] = useState(role === "farmer" ? "field_crop" : "nursery_tray");
  const [crop, setCrop] = useState("Tomato");
  const [stage, setStage] = useState(role === "farmer" ? "field_basal" : "seedling");
  const [trayCount, setTrayCount] = useState("100");
  const [plantsPerTray, setPlantsPerTray] = useState("98");
  const [areaAcres, setAreaAcres] = useState("1.5");
  const [soilTestId, setSoilTestId] = useState("");
  const [waterEc, setWaterEc] = useState("0.5");
  const [organicPriority, setOrganicPriority] = useState(false);
  const [planTitle, setPlanTitle] = useState("Rabi Fertigation Schedule");
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [savingPlan, setSavingPlan] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [savedNotice, setSavedNotice] = useState("");

  const { data: soilTests = [] } = useQuery({
    queryKey: QUERY_KEYS.soilTests,
    queryFn: () => apiClient.listSoilTests(),
    enabled: isAuthenticated,
  });

  const { data: savedPlans = [] } = useQuery({
    queryKey: QUERY_KEYS.fertigationPlans,
    queryFn: () => apiClient.listFertigationPlans(),
    enabled: isAuthenticated,
  });

  const buildPayload = () => ({
    mode,
    crop,
    stage,
    tray_count: Number(trayCount) || 50,
    plants_per_tray: Number(plantsPerTray) || 98,
    area_acres: Number(areaAcres) || 1.0,
    soil_test_id: soilTestId || null,
    water_ec_ds_m: Number(waterEc) || 0.4,
    organic_priority: organicPriority,
  });

  const handleCalculate = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg("");
    setSavedNotice("");
    try {
      const res = await apiClient.calculateFertigation(buildPayload());
      setResult(res);
    } catch (err) {
      setErrorMsg(err?.message || "Could not calculate fertigation balance.");
    } finally {
      setBusy(false);
    }
  };

  const handleSavePlan = async () => {
    if (!result) return;
    setSavingPlan(true);
    setErrorMsg("");
    try {
      await apiClient.saveFertigationPlan({
        title: planTitle.trim() || `${result.crop} ${result.mode} plan`,
        request: buildPayload(),
      });
      await invalidateDomainQueries(queryClient, [QUERY_KEYS.fertigationPlans]);
      setSavedNotice("Fertigation & nutrient balance plan saved.");
    } catch (err) {
      setErrorMsg(err?.message || "Could not save plan.");
    } finally {
      setSavingPlan(false);
    }
  };

  const handleDeletePlan = async (id) => {
    try {
      await apiClient.deleteFertigationPlan(id);
      await invalidateDomainQueries(queryClient, [QUERY_KEYS.fertigationPlans]);
    } catch (err) {
      setErrorMsg(err?.message || "Failed to remove plan.");
    }
  };

  if (isLoading) return <p className="text-sm text-[#64748B]">Loading fertigation planner...</p>;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Horticulture Fertigation & Nutrient Balancing"
        description="Deterministic ICAR-IIHR / SAU nutrient calculations for nursery pro-trays and orchard/field crops — never LLM-guessed dosages."
        breadcrumbs={[{ label: "Home", href: "/" }, { label: "Fertigation & Fertilizers" }]}
      />

      {!isAuthenticated && (
        <Card className="border-[#cbded0] bg-[#f2f8f3]">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
            <span>Sign in to compute crop fertigation balances and link saved soil/media tests.</span>
            <Button asChild size="sm">
              <Link href="/login">Sign in</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {errorMsg && (
        <div role="alert" className="rounded-[10px] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {errorMsg}
        </div>
      )}
      {savedNotice && (
        <div className="flex items-center gap-2 rounded-[10px] border border-[#b9dcc2] bg-[#f2f8f3] px-4 py-3 text-sm text-[#0A5030]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{savedNotice}</span>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FlaskConical className="h-5 w-5 text-[#0A5030]" />
              Nutrient Balance Parameters
            </CardTitle>
            <CardDescription>Select pro-tray nursery dosing or field area application.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCalculate} className="space-y-4">
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant={mode === "nursery_tray" ? "default" : "outline"}
                  onClick={() => {
                    setMode("nursery_tray");
                    setStage("seedling");
                  }}
                >
                  Nursery Pro-Trays
                </Button>
                <Button
                  type="button"
                  variant={mode === "field_crop" ? "default" : "outline"}
                  onClick={() => {
                    setMode("field_crop");
                    setStage("field_basal");
                  }}
                >
                  Field Horticulture
                </Button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="fert-crop">Horticulture Crop</Label>
                  <select id="fert-crop" className="h-9 w-full rounded-[10px] border border-[#CBD5CE] bg-white px-3 text-sm" value={crop} onChange={(e) => setCrop(e.target.value)}>
                    {CROPS.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="fert-stage">Growth Stage</Label>
                  <select id="fert-stage" className="h-9 w-full rounded-[10px] border border-[#CBD5CE] bg-white px-3 text-sm" value={stage} onChange={(e) => setStage(e.target.value)}>
                    {mode === "nursery_tray" ? (
                      <>
                        <option value="sown">Sown (Radicle emergence)</option>
                        <option value="germination">Germination</option>
                        <option value="seedling">Seedling Pro-Tray Growth</option>
                        <option value="hardening">Pre-Dispatch Hardening</option>
                      </>
                    ) : (
                      <>
                        <option value="field_basal">Field Basal Transplant</option>
                        <option value="vegetative">Vegetative Growth</option>
                        <option value="flowering">Flowering &amp; Fruit Set</option>
                      </>
                    )}
                  </select>
                </div>
              </div>

              {mode === "nursery_tray" ? (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="tray-count">Pro-Tray Count</Label>
                    <Input id="tray-count" type="number" min="1" value={trayCount} onChange={(e) => setTrayCount(e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="cells-tray">Cells / Tray</Label>
                    <Input id="cells-tray" type="number" min="1" value={plantsPerTray} onChange={(e) => setPlantsPerTray(e.target.value)} />
                  </div>
                </div>
              ) : (
                <div className="space-y-1">
                  <Label htmlFor="area-acres">Target Field Area (Acres)</Label>
                  <Input id="area-acres" type="number" step="0.1" min="0.1" value={areaAcres} onChange={(e) => setAreaAcres(e.target.value)} />
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="soil-link">Use Saved Soil / Media Test</Label>
                  <select id="soil-link" className="h-9 w-full rounded-[10px] border border-[#CBD5CE] bg-white px-3 text-sm" value={soilTestId} onChange={(e) => setSoilTestId(e.target.value)}>
                    <option value="">Default baseline reference</option>
                    {soilTests.map((t) => (
                      <option key={t.id} value={t.id}>{t.label} (pH {t.ph})</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="water-ec">Irrigation Water EC (dS/m)</Label>
                  <Input id="water-ec" type="number" step="0.05" min="0" value={waterEc} onChange={(e) => setWaterEc(e.target.value)} />
                </div>
              </div>

              <label className="flex items-center gap-2 text-sm text-[#17251D]">
                <input type="checkbox" checked={organicPriority} onChange={(e) => setOrganicPriority(e.target.checked)} />
                Prioritize organic &amp; bio-inoculant substitution
              </label>

              <Button type="submit" disabled={busy || !isAuthenticated} className="w-full">
                {busy ? "Computing ICAR balance..." : "Calculate Fertigation & Nutrient Plan"}
              </Button>
            </form>
          </CardContent>
        </Card>

        <div className="space-y-6 lg:col-span-7">
          {result ? (
            <Card>
              <CardHeader className="flex flex-row items-start justify-between gap-3">
                <div>
                  <CardTitle>{result.crop} — {result.mode === "nursery_tray" ? "Pro-Tray WSF Schedule" : "Field Split Schedule"}</CardTitle>
                  <CardDescription>{result.citation}</CardDescription>
                </div>
                <StatusBadge label={`Est. ₹${result.estimated_cost_inr.toLocaleString()}`} tone="success" />
              </CardHeader>
              <CardContent className="space-y-4">
                {result.warnings?.map((w) => (
                  <div key={w} className="flex items-start gap-2 rounded-[10px] border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{w}</span>
                  </div>
                ))}

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {Object.entries(result.product_quantities || {})
                    .filter(([k]) => k !== "mode")
                    .map(([k, v]) => (
                      <div key={k} className="rounded-[10px] border border-[#E2E8E3] bg-[#F7F9F7] p-2.5">
                        <p className="text-[11px] uppercase tracking-wide text-[#64748B]">{k.replace(/_/g, " ")}</p>
                        <p className="mt-1 text-sm font-bold text-[#0A5030]">{typeof v === "number" ? v.toLocaleString() : String(v)}</p>
                      </div>
                    ))}
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[#64748B]">Split Application &amp; Organic Equivalents</p>
                  {result.split_schedule?.map((row, idx) => (
                    <div key={idx} className="rounded-[10px] border border-[#E2E8E3] p-3 text-xs space-y-1">
                      <p className="font-semibold text-[#17251D]">{row.stage.replace(/_/g, " ").toUpperCase()} {row.timing ? `· ${row.timing}` : ""}</p>
                      <p className="text-[#405349]">{row.formula || `Urea: ${row.urea_kg} kg · DAP: ${row.dap_kg} kg · MOP: ${row.mop_kg} kg · ${row.organic}`}</p>
                      {row.frequency && <p className="text-[#64748B]">{row.frequency}</p>}
                    </div>
                  ))}
                  <div className="rounded-[10px] bg-[#eaf5ec] p-3 text-xs text-[#0A5030]">
                    <strong>Bio / Organic Integration:</strong> {result.organic_alternatives?.join(" · ")}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t pt-3">
                  <Input className="max-w-xs" value={planTitle} onChange={(e) => setPlanTitle(e.target.value)} placeholder="Plan name" />
                  <Button type="button" variant="secondary" disabled={savingPlan} onClick={() => void handleSavePlan()}>
                    <BookmarkPlus className="h-4 w-4" />
                    {savingPlan ? "Saving..." : "Save Plan"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void apiClient.downloadFertigationPdfBlob(buildPayload()).then((b) => triggerPdfDownload(b, `fertigation-${crop.toLowerCase()}.pdf`)).catch((err) => setErrorMsg(err?.message || "PDF download failed."))}
                  >
                    <Download className="h-4 w-4" />
                    Download PDF
                  </Button>
                </div>
                <p className="text-xs text-[#64748B]">{result.disclaimer}</p>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Upload Fertilizer / Nutrient Bag Label</CardTitle>
                <CardDescription>Store grade photos in private <code>fertilizer-images</code> bucket alongside saved dosing plans.</CardDescription>
              </CardHeader>
              <CardContent>
                <FileUploader bucket="fertilizer-images" label="Upload WSF or micronutrient label image" />
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {savedPlans.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Saved Fertigation Schedules ({savedPlans.length})</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-2">
            {savedPlans.map((p) => (
              <div key={p.id} className="flex items-start justify-between gap-2 rounded-[10px] border border-[#E2E8E3] p-3 text-sm">
                <div>
                  <p className="font-semibold text-[#17251D]">{p.title}</p>
                  <p className="text-xs text-[#64748B]">
                    {p.plan?.crop} · {p.plan?.mode} · Est. ₹{p.plan?.estimated_cost_inr}
                  </p>
                </div>
                <Button size="sm" variant="ghost" onClick={() => void handleDeletePlan(p.id)}>
                  <Trash2 className="h-4 w-4 text-red-600" />
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
