"use client";
import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Wheat, ArrowRight, ShieldCheck, Sprout } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/features/auth/auth-context";
import { apiClient } from "@/lib/api-client";
import { QUERY_KEYS } from "@/lib/domain-queries";

export default function CropRecommendPage() {
  const { isAuthenticated, role, isLoading } = useAuth();
  const [soilTestId, setSoilTestId] = useState("");
  const [fieldId, setFieldId] = useState("");
  const [ph, setPh] = useState("6.6");
  const [ec, setEc] = useState("0.6");
  const [season, setSeason] = useState("rabi");
  const [waterSource, setWaterSource] = useState("drip");
  const [temperatureC, setTemperatureC] = useState("25");
  const [protectedCultivation, setProtectedCultivation] = useState(role === "nursery");
  const [output, setOutput] = useState(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const { data: soilTests = [] } = useQuery({
    queryKey: QUERY_KEYS.soilTests,
    queryFn: () => apiClient.listSoilTests(),
    enabled: isAuthenticated,
  });

  const { data: fields = [] } = useQuery({
    queryKey: ["farmer", "fields"],
    queryFn: () => apiClient.listFarmerFields(),
    enabled: isAuthenticated && role === "farmer",
  });

  const handleFieldPick = (id) => {
    setFieldId(id);
    const matched = fields.find((f) => f.id === id);
    if (matched?.water_source) setWaterSource(matched.water_source);
  };

  const handleSoilPick = (id) => {
    setSoilTestId(id);
    const matched = soilTests.find((t) => t.id === id);
    if (matched) {
      setPh(String(matched.ph));
      if (matched.ec_ds_m != null) setEc(String(matched.ec_ds_m));
    }
  };

  const handleRecommend = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg("");
    try {
      const res = await apiClient.recommendCrops({
        soil_test_id: soilTestId || null,
        field_id: fieldId || null,
        ph: Number(ph) || 6.6,
        ec_ds_m: Number(ec) || 0.6,
        season,
        water_source: waterSource,
        temperature_c: Number(temperatureC) || 25,
        protected_cultivation: Boolean(protectedCultivation),
      });
      setOutput(res);
    } catch (err) {
      setErrorMsg(err?.message || "Could not evaluate crop and rootstock suitability.");
    } finally {
      setBusy(false);
    }
  };

  if (isLoading) return <p className="text-sm text-[#64748B]">Loading horticulture crop recommender...</p>;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Horticulture Crop & Graft Rootstock Recommender"
        description="Matches soil/media pH, salinity EC, season, water source, and protected cultivation against ICAR suitability rules and live verified nursery batches."
        breadcrumbs={[{ label: "Home", href: "/" }, { label: "Crop Recommendations" }]}
      />

      {!isAuthenticated && (
        <Card className="border-[#cbded0] bg-[#f2f8f3]">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
            <span>Sign in to run live recommendations linked to your saved soil records and marketplace seedlings.</span>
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

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Site, Substrate &amp; Transplanting Profile</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleRecommend} className="grid gap-4 md:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="rec-soil">Saved Soil / Media Test</Label>
              <select id="rec-soil" className="h-9 w-full rounded-[10px] border border-[#CBD5CE] bg-white px-3 text-sm" value={soilTestId} onChange={(e) => handleSoilPick(e.target.value)}>
                <option value="">Manual pH &amp; EC values</option>
                {soilTests.map((t) => (
                  <option key={t.id} value={t.id}>{t.label} (pH {t.ph})</option>
                ))}
              </select>
            </div>
            {role === "farmer" && (
              <div className="space-y-1">
                <Label htmlFor="rec-field">Saved Farm Field</Label>
                <select id="rec-field" className="h-9 w-full rounded-[10px] border border-[#CBD5CE] bg-white px-3 text-sm" value={fieldId} onChange={(e) => handleFieldPick(e.target.value)}>
                  <option value="">Any field</option>
                  {fields.map((f) => (
                    <option key={f.id} value={f.id}>{f.name} ({f.water_source})</option>
                  ))}
                </select>
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor="rec-season">Transplanting Season</Label>
              <select id="rec-season" className="h-9 w-full rounded-[10px] border border-[#CBD5CE] bg-white px-3 text-sm" value={season} onChange={(e) => setSeason(e.target.value)}>
                <option value="rabi">Rabi (Oct-Feb)</option>
                <option value="kharif">Kharif (Jun-Sep)</option>
                <option value="zaid">Zaid (Mar-May)</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="rec-water">Water Source</Label>
              <select id="rec-water" className="h-9 w-full rounded-[10px] border border-[#CBD5CE] bg-white px-3 text-sm" value={waterSource} onChange={(e) => setWaterSource(e.target.value)}>
                <option value="drip">Micro Drip</option>
                <option value="borewell">Borewell</option>
                <option value="canal">Canal</option>
                <option value="rainfed">Rainfed</option>
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <Label htmlFor="rec-ph">pH</Label>
                <Input id="rec-ph" type="number" step="0.1" value={ph} onChange={(e) => setPh(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="rec-ec">EC dS/m</Label>
                <Input id="rec-ec" type="number" step="0.1" value={ec} onChange={(e) => setEc(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="rec-temp">Temp °C</Label>
                <Input id="rec-temp" type="number" value={temperatureC} onChange={(e) => setTemperatureC(e.target.value)} />
              </div>
            </div>
            <div className="flex flex-col justify-end gap-2">
              <label className="flex items-center gap-2 text-sm text-[#17251D]">
                <input type="checkbox" checked={protectedCultivation} onChange={(e) => setProtectedCultivation(e.target.checked)} />
                Polyhouse / Shade-net protected cultivation
              </label>
              <Button type="submit" disabled={busy || !isAuthenticated}>
                {busy ? "Evaluating top 3 crops..." : "Recommend Top 3 Horticulture Crops"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {output?.recommendations?.length > 0 && (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-3">
            {output.recommendations.map((rec) => (
              <Card key={rec.crop} className="flex flex-col justify-between">
                <CardHeader>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-[#DCEEE3] text-[#0A5030]">
                        <Wheat className="h-4 w-4" />
                      </div>
                      <div>
                        <CardTitle className="text-base">{rec.crop}</CardTitle>
                        <CardDescription className="text-xs">{rec.recommended_cultivar}</CardDescription>
                      </div>
                    </div>
                    <StatusBadge label={`${rec.suitability} (${rec.suitability_score}%)`} tone={rec.suitability === "High Fit" ? "success" : "warning"} />
                  </div>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  <p className="rounded-[8px] bg-[#F7F9F7] p-2.5 text-xs text-[#17251D]">
                    <strong>Rootstock / Plug:</strong> {rec.rootstock}
                  </p>
                  <p className="text-xs text-[#405349] leading-5">{rec.reasons}</p>
                  <p className="text-xs text-[#64748B]">
                    <strong>Care &amp; Limitations:</strong> {rec.limitations}
                  </p>

                  {rec.matching_listings?.length > 0 ? (
                    <div className="space-y-1.5 border-t pt-2.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-[#0A5030]">Live Nursery Batches Available</p>
                      {rec.matching_listings.map((item) => (
                        <div key={item.id} className="flex items-center justify-between rounded-[8px] border border-[#E2E8E3] px-2.5 py-1.5 text-xs">
                          <div>
                            <p className="font-medium text-[#17251D] flex items-center gap-1">
                              {item.nursery_name}
                              {item.verified && <ShieldCheck className="h-3.5 w-3.5 text-[#0A5030]" />}
                            </p>
                            <p className="text-[#64748B]">{item.plant_count} plants · ₹{item.price_per_plant}/plant</p>
                          </div>
                          <Button asChild size="sm" variant="outline">
                            <Link href={rec.marketplace_url}>View</Link>
                          </Button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="border-t pt-2.5 text-xs text-[#64748B]">No active ready stock listed yet — request custom propagation below.</p>
                  )}

                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button asChild size="sm" variant="secondary">
                      <Link href={rec.marketplace_url}>
                        <Sprout className="h-3.5 w-3.5" />
                        Browse Marketplace
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </Button>
                    <Button asChild size="sm" variant="outline">
                      <Link href={rec.plant_request_url}>Custom Pre-Request</Link>
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
          <p className="text-xs text-[#64748B]">{output.disclaimer}</p>
        </div>
      )}
    </div>
  );
}
