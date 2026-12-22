"use client";

import { useRef, useState } from "react";
import { apiClient } from "@/lib/api-client";
import { parseCombinedSeedlingCsv } from "@/features/nursery/seedling-csv";

const template = "space,structure_type,capacity,section,batch_name,crop,variety,sowing_date,planting_date,expected_ready_date,seasonal_suitability,seed_quantity,germinated_count,plant_count,tray_count,plants_per_tray,growth_stage,status,notes\nNorth Polyhouse,polyhouse,1000,Section A,Tomato January,Tomato,Local,2026-01-15,,2026-02-15,,100,80,75,2,50,seedling,active,\nNorth Polyhouse,polyhouse,1000,Section A,Chilli January,Chilli,Local,2026-01-16,,,,100,70,65,2,50,seedling,active,\nNorth Polyhouse,polyhouse,1000,Section A,Okra January,Okra,Local,2026-01-17,,,,100,80,75,2,50,seedling,active,\nNorth Polyhouse,polyhouse,1000,Section A,Brinjal January,Brinjal,Local,2026-01-18,,,,100,80,75,2,50,seedling,active,\nNorth Polyhouse,polyhouse,1000,Section A,Pepper January,Pepper,Local,2026-01-19,,,,100,80,75,2,50,seedling,active,\n";

export async function importSeedlingCsv(file, onImported, setProgress = () => {}) {
    if (!file.name.toLowerCase().endsWith(".csv") || file.size > 2 * 1024 * 1024) return { summary: "Choose a CSV file no larger than 2 MB.", errors: [] };
    try {
      const spaces = await apiClient.listNurserySheds();
      const parsed = parseCombinedSeedlingCsv(await file.text(), spaces);
      if (parsed.errors.length) return { summary: "Nothing imported. Correct these rows and try again.", errors: parsed.errors };
      if (!parsed.rowCount) return { summary: "The CSV does not contain any data rows.", errors: [] };
      const ids = new Map(), failures = [];
      for (const group of parsed.groups) if (group.existing) ids.set(group.key || `id:${group.existing.id}`, group.existing.id);
      const formatErr = (err, fallback) => `${err?.message || fallback}${err?.details?.[0]?.msg ? ` (${err.details[0].msg})` : ""}`;
      let spacesCreated = 0, batchesCreated = 0, processed = 0;
      for (const space of parsed.newSpaces) {
        try { const saved = await apiClient.createNurseryShed(space.payload); ids.set(space.key, saved.id); spacesCreated += 1; }
        catch (err) { failures.push(`Row ${space.line}: Could not create ${space.payload.name}: ${formatErr(err, "Unknown error")}. Its batches were skipped.`); }
        setProgress(`Created ${spacesCreated} of ${parsed.newSpaces.length} new spaces`);
      }
      for (const batch of parsed.batchRows) {
        const shedId = ids.get(batch.spaceKey);
        if (!shedId) failures.push(`Row ${batch.line}: Batch skipped because its space was not created.`);
        else {
          try { await apiClient.createNurseryBatch({ ...batch.payload, shed_id: shedId }); batchesCreated += 1; }
          catch (err) { failures.push(`Row ${batch.line}: ${formatErr(err, "Could not create this batch.")}`); }
        }
        processed += 1; setProgress(`Processed ${processed} of ${parsed.batchRows.length} batches`);
      }
      let refreshError = "";
      if (spacesCreated || batchesCreated) { try { await onImported(); } catch { refreshError = " Refresh the page to see saved records."; } }
      return { summary: `Created ${spacesCreated} growing spaces and ${batchesCreated} of ${parsed.batchRows.length} batches.${refreshError}${failures.length ? " Some records were saved; remove successful batch rows before retrying to avoid duplicates." : " Re-uploading will create duplicate batches."}`, errors: failures };
    } catch (err) { return { summary: "Could not import the CSV.", errors: [err.message || "Check the file format."] }; }
}

export function SeedlingCsvImport({ onImported }) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [report, setReport] = useState(null);
  const input = useRef(null);
  function download() {
    const url = URL.createObjectURL(new Blob([template], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = "polyhouses-and-batches.csv"; link.click(); URL.revokeObjectURL(url);
  }
  async function upload(event) {
    const file = event.target.files?.[0]; event.target.value = "";
    if (!file) return;
    setReport(null);
    setBusy(true);
    try {
      setReport(await importSeedlingCsv(file, onImported, setProgress));
    }
    finally { setBusy(false); setProgress(""); }
  }
  return <section className="rounded-xl border border-[#dce8df] bg-white p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-base font-semibold text-[#17251D]">Import growing spaces and batches (CSV)</h2>
        <p className="mt-0.5 text-xs text-[#53685b]">Use one row per batch (up to 100 rows). New polyhouses or sheds are created automatically.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={download} disabled={busy} className="rounded-lg border border-[#cbd5ce] bg-white px-3 py-2 text-xs font-medium text-[#0A5030] hover:bg-[#f2f8f4] disabled:opacity-50">Download CSV template</button>
        <input ref={input} type="file" accept=".csv,text/csv" className="sr-only" aria-label="Choose CSV to import" onChange={upload}/>
        <button type="button" disabled={busy} onClick={() => input.current?.click()} className="rounded-lg bg-[#0A5030] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#083f26] disabled:opacity-50">{busy ? "Importing..." : "Upload CSV"}</button>
      </div>
    </div>
    <details className="mt-2.5 text-xs text-[#53685b]">
      <summary className="cursor-pointer select-none font-medium text-[#0A5030] hover:underline">View CSV column requirements &amp; format guide</summary>
      <p className="mt-2 rounded-lg bg-[#F7FAF7] p-3 leading-relaxed">Required columns: space, section, crop, variety, sowing_date, seed_quantity. For new spaces, provide capacity and optionally structure_type. A section is a location, not a tray. Provide tray_count and plants_per_tray for each batch together, or leave both empty. Counts must be whole numbers; current plants cannot exceed germinated seeds or tray capacity. Set status to active or closed (archived), and growth_stage to sown, germination, seedling, or ready. Blank status defaults to active. Dates use YYYY-MM-DD. Leave batch fields empty to create a space and section without a batch. Existing spaces must already contain the listed sections. Maximum 100 rows.</p>
    </details>
    {progress && <p role="status" className="mt-3 text-sm text-[#0A5030]">{progress}</p>}
    {report && <div role={report.errors.length ? "alert" : "status"} className="mt-3 rounded-lg border border-[#d5e4d8] bg-[#f4f9f5] p-3 text-sm"><p>{report.summary}</p>{report.errors.length > 0 && <ul className="mt-2 list-inside list-disc space-y-1">{report.errors.map((error, index) => <li key={index}>{error}</li>)}</ul>}</div>}
  </section>;
}
