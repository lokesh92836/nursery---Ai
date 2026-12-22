"use client";
import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Layers, Sparkles, Trash2, CheckCircle2, AlertTriangle, FlaskConical } from "lucide-react";
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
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
import { compressImageFile } from "@/lib/image-compression";

const EMPTY_FORM = {
  sample_kind: "nursery_media",
  media_type: "cocopeat",
  label: "Polyhouse Cocopeat Tray Lot",
  field_id: "",
  shed_id: "",
  lab_name: "",
  test_date: new Date().toISOString().slice(0, 10),
  report_file_id: "",
  ph: "6.2",
  ec_ds_m: "0.7",
  organic_carbon_pct: "1.4",
  nitrogen_kg_ha: "260",
  phosphorus_kg_ha: "20",
  potassium_kg_ha: "210",
  calcium_ppm: "220",
  magnesium_ppm: "75",
  sulfur_ppm: "18",
  zinc_ppm: "1.4",
  iron_ppm: "12.0",
  boron_ppm: "0.8",
  porosity_pct: "26",
  notes: "",
};

function toneForRating(r) {
  if (r === "optimal") return "success";
  if (r === "high") return "warning";
  return "danger";
}

export default function SoilPage() {
  const { isAuthenticated, role, isLoading } = useAuth();
  const queryClient = useQueryClient();
  const [form, setForm] = useState(EMPTY_FORM);
  const [extractMsg, setExtractMsg] = useState("");
  const [extractLoading, setExtractLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [imageDataUri, setImageDataUri] = useState("");

  const { data: tests = [], isLoading: loadingTests } = useQuery({
    queryKey: QUERY_KEYS.soilTests,
    queryFn: () => apiClient.listSoilTests(),
    enabled: isAuthenticated,
  });

  const { data: sheds = [] } = useQuery({
    queryKey: QUERY_KEYS.nurserySheds,
    queryFn: () => apiClient.listNurserySheds(),
    enabled: isAuthenticated && role === "nursery",
  });

  const { data: fields = [] } = useQuery({
    queryKey: ["farmer", "fields"],
    queryFn: () => apiClient.listFarmerFields(),
    enabled: isAuthenticated && role === "farmer",
  });

  const updateField = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const handleScanUpload = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setErrorMsg("");
    setExtractMsg("");
    try {
      const compressed = await compressImageFile(file);
      const blob = compressed?.file || file;
      const reader = new FileReader();
      reader.onload = async () => {
        const uri = typeof reader.result === "string" ? reader.result : "";
        setImageDataUri(uri);
        if (!uri) return;
        setExtractLoading(true);
        try {
          const res = await apiClient.extractSoilReport({
            image_data_uri: uri,
            sample_kind: form.sample_kind,
            media_type: form.media_type,
          });
          setExtractMsg(res.message || "Review extracted lab values below before saving.");
          const f = res.fields || {};
          setForm((prev) => ({
            ...prev,
            lab_name: f.lab_name || prev.lab_name,
            ph: f.ph != null ? String(f.ph) : prev.ph,
            ec_ds_m: f.ec_ds_m != null ? String(f.ec_ds_m) : prev.ec_ds_m,
            organic_carbon_pct: f.organic_carbon_pct != null ? String(f.organic_carbon_pct) : prev.organic_carbon_pct,
            nitrogen_kg_ha: f.nitrogen_kg_ha != null ? String(f.nitrogen_kg_ha) : prev.nitrogen_kg_ha,
            phosphorus_kg_ha: f.phosphorus_kg_ha != null ? String(f.phosphorus_kg_ha) : prev.phosphorus_kg_ha,
            potassium_kg_ha: f.potassium_kg_ha != null ? String(f.potassium_kg_ha) : prev.potassium_kg_ha,
            calcium_ppm: f.calcium_ppm != null ? String(f.calcium_ppm) : prev.calcium_ppm,
            magnesium_ppm: f.magnesium_ppm != null ? String(f.magnesium_ppm) : prev.magnesium_ppm,
            sulfur_ppm: f.sulfur_ppm != null ? String(f.sulfur_ppm) : prev.sulfur_ppm,
            zinc_ppm: f.zinc_ppm != null ? String(f.zinc_ppm) : prev.zinc_ppm,
            iron_ppm: f.iron_ppm != null ? String(f.iron_ppm) : prev.iron_ppm,
            boron_ppm: f.boron_ppm != null ? String(f.boron_ppm) : prev.boron_ppm,
            porosity_pct: f.porosity_pct != null ? String(f.porosity_pct) : prev.porosity_pct,
          }));
        } catch (err) {
          setErrorMsg(err?.message || "Could not extract report image. Edit numbers manually.");
        } finally {
          setExtractLoading(false);
        }
      };
      reader.readAsDataURL(blob);
    } catch {
      setErrorMsg("Unable to read image for extraction.");
    }
  };

  const toNum = (v) => (v === "" || v === null || v === undefined ? null : Number(v));

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setStatusMsg("");
    setErrorMsg("");
    try {
      const payload = {
        sample_kind: form.sample_kind,
        media_type: form.media_type,
        label: form.label.trim() || "Lab Test Entry",
        field_id: form.field_id || null,
        shed_id: form.shed_id || null,
        lab_name: form.lab_name.trim(),
        test_date: form.test_date || null,
        report_file_id: form.report_file_id || null,
        ph: Number(form.ph),
        ec_ds_m: toNum(form.ec_ds_m),
        organic_carbon_pct: toNum(form.organic_carbon_pct),
        nitrogen_kg_ha: Number(form.nitrogen_kg_ha),
        phosphorus_kg_ha: Number(form.phosphorus_kg_ha),
        potassium_kg_ha: Number(form.potassium_kg_ha),
        calcium_ppm: toNum(form.calcium_ppm),
        magnesium_ppm: toNum(form.magnesium_ppm),
        sulfur_ppm: toNum(form.sulfur_ppm),
        zinc_ppm: toNum(form.zinc_ppm),
        iron_ppm: toNum(form.iron_ppm),
        boron_ppm: toNum(form.boron_ppm),
        porosity_pct: toNum(form.porosity_pct),
        notes: form.notes.trim(),
      };
      await apiClient.createSoilTest(payload);
      await invalidateDomainQueries(queryClient, [QUERY_KEYS.soilTests]);
      setStatusMsg("Measured test saved and evaluated against horticulture thresholds.");
    } catch (err) {
      setErrorMsg(err?.message || "Could not save soil or substrate test.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    try {
      await apiClient.deleteSoilTest(id);
      await invalidateDomainQueries(queryClient, [QUERY_KEYS.soilTests]);
    } catch (err) {
      setErrorMsg(err?.message || "Could not delete entry.");
    }
  };

  const chartData = [...tests]
    .slice(0, 12)
    .reverse()
    .map((t) => ({
      date: (t.test_date || t.created_at || "").slice(0, 10),
      ph: t.ph,
      ec: t.ec_ds_m ?? 0,
    }));

  if (isLoading) return <p className="text-sm text-[#64748B]">Loading soil &amp; nursery media workspace...</p>;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Soil & Nursery Growing Media Lab"
        description="Parse Soil Health Cards and cocopeat/pro-tray substrate reports, track EC & pH drift, and link verified values straight to fertigation planning."
        breadcrumbs={[{ label: "Home", href: "/" }, { label: "Soil & Media" }]}
        actions={
          <Button asChild variant="outline">
            <Link href="/fertilizers">
              <FlaskConical className="h-4 w-4" />
              Open Fertigation Balance
            </Link>
          </Button>
        }
      />

      {!isAuthenticated && (
        <Card className="border-[#cbded0] bg-[#f2f8f3]">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
            <span>Sign in as a Nursery Owner or Farmer to save and track lab analyses in Firestore.</span>
            <Button asChild size="sm">
              <Link href="/login">Sign in</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {errorMsg && (
        <div role="alert" className="flex items-center gap-2 rounded-[10px] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}
      {statusMsg && (
        <div className="flex items-center gap-2 rounded-[10px] border border-[#b9dcc2] bg-[#f2f8f3] px-4 py-3 text-sm text-[#0A5030]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Layers className="h-5 w-5 text-[#0A5030]" />
              Human-Verified Lab &amp; Substrate Entry
            </CardTitle>
            <CardDescription>
              Edit AI-extracted metrics or enter measured lab parameters before saving to longitudinal records.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="sample-kind">Sample Category</Label>
                  <select
                    id="sample-kind"
                    className="h-9 w-full rounded-[10px] border border-[#CBD5CE] bg-white px-3 text-sm"
                    value={form.sample_kind}
                    onChange={(e) => updateField("sample_kind", e.target.value)}
                  >
                    <option value="nursery_media">Nursery Substrate / Pro-Tray Media</option>
                    <option value="field_soil">Farm / Orchard Field Soil</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="media-type">Substrate / Soil Type</Label>
                  <select
                    id="media-type"
                    className="h-9 w-full rounded-[10px] border border-[#CBD5CE] bg-white px-3 text-sm"
                    value={form.media_type}
                    onChange={(e) => updateField("media_type", e.target.value)}
                  >
                    <option value="cocopeat">Washed Cocopeat</option>
                    <option value="potting_mix">Cocopeat : Vermiculite : Perlite Mix</option>
                    <option value="vermiculite">Vermiculite</option>
                    <option value="perlite">Perlite</option>
                    <option value="red_soil">Red Loam Soil</option>
                    <option value="black_cotton">Black Cotton Soil</option>
                    <option value="soil">General Field Soil</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="test-date">Test Date</Label>
                  <Input id="test-date" type="date" value={form.test_date} onChange={(e) => updateField("test_date", e.target.value)} />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="soil-label">Sample Label</Label>
                  <Input id="soil-label" required value={form.label} onChange={(e) => updateField("label", e.target.value)} placeholder="e.g. Polyhouse B2 Cocopeat Batch" />
                </div>
                {role === "nursery" ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="shed-link">Linked Nursery Space (Optional)</Label>
                    <select
                      id="shed-link"
                      className="h-9 w-full rounded-[10px] border border-[#CBD5CE] bg-white px-3 text-sm"
                      value={form.shed_id}
                      onChange={(e) => updateField("shed_id", e.target.value)}
                    >
                      <option value="">All nursery media</option>
                      {sheds.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.structure_type})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <Label htmlFor="field-link">Linked Farm Land (Optional)</Label>
                    <select
                      id="field-link"
                      className="h-9 w-full rounded-[10px] border border-[#CBD5CE] bg-white px-3 text-sm"
                      value={form.field_id}
                      onChange={(e) => updateField("field_id", e.target.value)}
                    >
                      <option value="">General farm test</option>
                      {fields.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="space-y-1">
                  <Label htmlFor="soil-ph">pH</Label>
                  <Input id="soil-ph" type="number" step="0.1" min="0" max="14" required value={form.ph} onChange={(e) => updateField("ph", e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="soil-ec">EC (dS/m)</Label>
                  <Input id="soil-ec" type="number" step="0.01" min="0" value={form.ec_ds_m} onChange={(e) => updateField("ec_ds_m", e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="soil-oc">Organic Carbon %</Label>
                  <Input id="soil-oc" type="number" step="0.01" min="0" value={form.organic_carbon_pct} onChange={(e) => updateField("organic_carbon_pct", e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="soil-porosity">Porosity %</Label>
                  <Input id="soil-porosity" type="number" step="0.5" min="0" max="100" value={form.porosity_pct} onChange={(e) => updateField("porosity_pct", e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="soil-n">N (kg/ha eq.)</Label>
                  <Input id="soil-n" type="number" step="1" min="0" required value={form.nitrogen_kg_ha} onChange={(e) => updateField("nitrogen_kg_ha", e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="soil-p">P (kg/ha eq.)</Label>
                  <Input id="soil-p" type="number" step="0.5" min="0" required value={form.phosphorus_kg_ha} onChange={(e) => updateField("phosphorus_kg_ha", e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="soil-k">K (kg/ha eq.)</Label>
                  <Input id="soil-k" type="number" step="1" min="0" required value={form.potassium_kg_ha} onChange={(e) => updateField("potassium_kg_ha", e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="soil-ca">Calcium (ppm)</Label>
                  <Input id="soil-ca" type="number" step="1" min="0" value={form.calcium_ppm} onChange={(e) => updateField("calcium_ppm", e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="soil-zn">Zinc (ppm)</Label>
                  <Input id="soil-zn" type="number" step="0.1" min="0" value={form.zinc_ppm} onChange={(e) => updateField("zinc_ppm", e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="soil-fe">Iron (ppm)</Label>
                  <Input id="soil-fe" type="number" step="0.1" min="0" value={form.iron_ppm} onChange={(e) => updateField("iron_ppm", e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="soil-b">Boron (ppm)</Label>
                  <Input id="soil-b" type="number" step="0.1" min="0" value={form.boron_ppm} onChange={(e) => updateField("boron_ppm", e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="lab-name">Laboratory Name</Label>
                  <Input id="lab-name" value={form.lab_name} onChange={(e) => updateField("lab_name", e.target.value)} placeholder="State Agri Lab / IIHR" />
                </div>
              </div>

              <Button type="submit" disabled={saving || !isAuthenticated}>
                {saving ? "Saving lab test..." : "Save Verified Soil / Media Test"}
              </Button>
            </form>
          </CardContent>
        </Card>

        <div className="space-y-6 lg:col-span-5">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Sparkles className="h-4 w-4 text-[#0A5030]" />
                AI Lab Report Extraction &amp; Storage
              </CardTitle>
              <CardDescription>
                Upload your lab PDF/photo to private <code>soil-reports</code> storage and optionally extract photo values into the editable form.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <FileUploader
                bucket="soil-reports"
                accept="application/pdf,image/jpeg,image/png,image/webp"
                label="Upload Soil Health Card or Media Lab PDF"
                onUploaded={(meta) => updateField("report_file_id", meta.file_id)}
                onRemoved={() => updateField("report_file_id", "")}
              />
              <div className="rounded-[10px] border border-[#E2E8E3] bg-[#F7F9F7] p-3 space-y-2">
                <Label htmlFor="ai-scan-input" className="text-xs font-semibold text-[#17251D]">
                  Quick AI OCR Extract from Report Photo
                </Label>
                <input
                  id="ai-scan-input"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="block w-full text-xs text-[#64748B]"
                  onChange={(e) => void handleScanUpload(e)}
                />
                {extractLoading && <p className="text-xs text-[#0A5030]">Extracting lab numbers for review...</p>}
                {extractMsg && (
                  <p className="text-xs text-[#0A5030]">
                    {extractMsg} {imageDataUri ? "(Preview attached locally for OCR)." : ""}
                  </p>
                )}
              </div>
            </CardContent>
          </Card>

          {chartData.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Substrate / Soil pH &amp; EC Trend</CardTitle>
              </CardHeader>
              <CardContent className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="date" fontSize={11} />
                    <YAxis fontSize={11} />
                    <Tooltip />
                    <Line type="monotone" dataKey="ph" name="pH" stroke="#0A5030" strokeWidth={2} />
                    <Line type="monotone" dataKey="ec" name="EC (dS/m)" stroke="#D97706" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Saved Soil &amp; Nursery Media Tests ({tests.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {loadingTests ? (
            <p className="text-sm text-[#64748B]">Loading saved tests...</p>
          ) : tests.length === 0 ? (
            <p className="text-sm text-[#64748B]">No saved lab records yet. Enter measured parameters above and save your first test.</p>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {tests.map((item) => (
                <div key={item.id} className="rounded-[12px] border border-[#E2E8E3] bg-white p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-[#17251D]">{item.label}</p>
                      <p className="text-xs text-[#64748B]">
                        {item.sample_kind === "nursery_media" ? "Nursery Media" : "Field Soil"} · {item.media_type} · {item.test_date || item.created_at?.slice(0, 10)}
                      </p>
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => void handleDelete(item.id)} aria-label="Delete lab test">
                      <Trash2 className="h-4 w-4 text-red-600" />
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(item.ratings || {}).slice(0, 6).map(([k, r]) => (
                      <StatusBadge key={k} label={`${k.replace(/_/g, " ")}: ${r}`} tone={toneForRating(r)} />
                    ))}
                  </div>
                  <p className="text-xs text-[#405349] leading-5">{item.advisory_summary}</p>
                  <p className="text-xs text-[#64748B]">
                    pH {item.ph} · EC {item.ec_ds_m ?? "—"} dS/m · N {item.nitrogen_kg_ha} · P {item.phosphorus_kg_ha} · K {item.potassium_kg_ha}
                  </p>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
