"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { apiClient, getStoredTokens } from "@/lib/api-client";
import { CROP_COLUMNS, parseCropCsv } from "./crop-csv";

export function CropCsvImport({ uid, landId, plots, onComplete, onBusyChange, disabled, today }) {
  const [rows, setRows] = useState([]), [plotId, setPlotId] = useState(""), [error, setError] = useState(""), [result, setResult] = useState(""), [busy, setBusy] = useState(false);
  const selectedPlot = plots.some(plot => plot.id === plotId) ? plotId : "";
  function downloadTemplate() {
    const csv = `\uFEFF${CROP_COLUMNS.join(",")}\r\nTomato,Cherry,Planted,2025-01-15,,100,plants,own seed,Planted,\r\n`;
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = "farmer-plants-template.csv"; document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function readFile(event) {
    const file = event.target.files?.[0]; event.target.value = ""; setRows([]); setError(""); setResult("");
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".csv") || file.size > 2 * 1024 * 1024) { setError("Choose a CSV file under 2 MB."); return; }
    try { setRows(parseCropCsv(await file.text(), today)); } catch (err) { setError(err.message); }
  }
  async function save() {
    if (!selectedPlot || !rows.length || rows.some(row => row.errors.length)) return;
    setBusy(true); onBusyChange(true); setError(""); setResult(""); let saved = 0;
    try {
      for (const row of rows) { if (getStoredTokens()?.uid !== uid) throw new Error("Your session changed."); await apiClient.createFarmerCrop({ ...row.payload, land_id: landId, plot_id: selectedPlot }); saved++; }
      setRows([]); setResult(`${saved} crop records imported.`); await onComplete();
    } catch (err) {
      setRows([]); setError(`${saved} records saved before the import stopped: ${err.message} Reload and check your records before trying again to avoid duplicates.`);
      await onComplete();
    } finally { setBusy(false); onBusyChange(false); }
  }
  return <section className="space-y-4 rounded-xl border border-[#dce9de] bg-white p-4 sm:p-5"><div><h2 className="text-lg font-semibold">Import plants from CSV</h2><p className="mt-1 text-sm text-slate-600">Choose a plot on the selected land. Review all rows before adding crop records.</p></div><div className="flex flex-wrap items-end gap-3"><label className="min-w-48 flex-1 text-sm font-medium">Plot<select value={selectedPlot} onChange={event => { setPlotId(event.target.value); setRows([]); setResult(""); setError(""); }} disabled={busy || disabled} className="mt-1 block w-full rounded-lg border bg-white px-3 py-2"><option value="">Select a plot</option>{plots.map(plot => <option key={plot.id} value={plot.id}>{plot.name}</option>)}</select></label><Button type="button" variant="outline" onClick={downloadTemplate}>Download template</Button><label className={`inline-flex min-h-10 cursor-pointer items-center rounded-lg border px-4 py-2 text-sm font-medium ${busy || disabled || !selectedPlot ? "opacity-50" : "text-[#0A5030]"}`}>Choose CSV<input type="file" accept=".csv,text/csv" className="sr-only" disabled={busy || disabled || !selectedPlot} onChange={readFile}/></label></div>{error && <p role="alert" className="text-sm text-red-700">{error}</p>}{result && <p role="status" className="text-sm text-green-800">{result}</p>}{rows.length > 0 && <><div className="max-h-64 space-y-2 overflow-y-auto rounded-lg bg-[#f7faf7] p-3">{rows.map(row => <div key={row.line} className="text-sm"><span className="font-medium">Row {row.line}: {row.payload.crop || "Unnamed crop"}</span>{row.errors.length ? <p className="text-red-700">{row.errors.join(" ")}</p> : <span className="text-slate-600"> - {row.payload.status}, {row.payload.quantity} {row.payload.unit}</span>}</div>)}</div><div className="flex flex-wrap items-center gap-3"><Button type="button" disabled={busy || rows.some(row => row.errors.length)} onClick={save}>{busy ? "Importing..." : `Import ${rows.length} records`}</Button><p className="text-xs text-slate-500">{rows.some(row => row.errors.length) ? "Correct the CSV and upload it again." : "Records will be added to the selected plot."}</p></div></>}</section>;
}
