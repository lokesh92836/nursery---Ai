"use client";
import { useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import Link from "next/link";
import { AlertCircle, CheckCircle2, QrCode, ShieldAlert } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { QRScanner } from "@/components/shared/qr-scanner";
import { useAuth } from "@/features/auth/auth-context";
import { useOfflineSync } from "@/features/offline/offline-context";
import { apiClient } from "@/lib/api-client";
import { spaceName } from "@/features/nursery/space-name";

export default function QRCheckPage() {
  const { isAuthenticated, isLoading, role } = useAuth();
  if (isLoading) return <p role="status">Checking your account...</p>;
  if (!isAuthenticated) return <p role="alert">Sign in to use QR tools. <Link className="text-[#0A5030] underline" href="/login">Sign in</Link></p>;
  if (role === "farmer") return <FarmerQRScanner/>;
  if (role === "nursery") return <NurseryQRGenerator/>;
  return <p role="alert">QR scanning is available to farmers. QR label generation is available to nursery owners.</p>;
}

function FarmerQRScanner() {
  const { online, enqueue } = useOfflineSync();
  const [result, setResult] = useState(null);
  const [resolving, setResolving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const onSynced = (event) => {
      const synced = event?.detail?.synced || [];
      for (const entry of synced) {
        if (entry?.item?.kind !== "qr_scan") continue;
        const payloadResult = entry.result;
        if (payloadResult?.passport) {
          setResult({ type: "passport", token: entry.item.payload?.token || "", passport: payloadResult.passport, verification: payloadResult.verification || null, listing: null });
          setError("");
        } else if (payloadResult?.matched) {
          setResult({ type: "passport", token: entry.item.payload?.token || "", passport: null, listing: payloadResult.matched });
          setError("");
        }
      }
    };
    window.addEventListener("krishinest:offline-synced", onSynced);
    return () => window.removeEventListener("krishinest:offline-synced", onSynced);
  }, []);

  async function handleScan(rawText) {
    setError("");
    setResult(null);
    if (!rawText || rawText.length > 5000) {
      setError("This QR code is empty or too large to read.");
      return;
    }

    let url = null;
    try { url = new URL(rawText, window.location.origin); } catch {}
    if (url?.pathname === "/tray-label" && url.hash) {
      try {
        const data = JSON.parse(decodeURIComponent(url.hash.slice(1)));
        if (!data || typeof data !== "object" || Array.isArray(data) ||
            typeof data.crop !== "string" || typeof data.batch !== "string" || typeof data.tray !== "string") {
          throw new Error("The QR does not contain complete tray details.");
        }
        if (!online) {
          await enqueue("qr_scan", null, { rawText, crop: data.crop, batch: data.batch, tray: data.tray }, `Tray QR: ${data.crop} (${data.tray})`);
        }
        setResult({ type: "tray", data, queuedOffline: !online });
        return;
      } catch (err) {
        setError(err.message || "This tray QR code is invalid or incomplete.");
        return;
      }
    }

    let token = "";
    if (url?.pathname.startsWith("/passport/")) {
      try { token = decodeURIComponent(url.pathname.slice("/passport/".length)); }
      catch {
        setError("This passport reference is malformed.");
        return;
      }
    } else if (/^[A-Za-z0-9_-]{1,120}$/.test(rawText)) token = rawText;
    if (token) {
      if (!online) {
        await enqueue("qr_scan", null, { rawText, token }, `Passport QR: ${token.slice(0, 16)}`);
        setResult({ type: "passport", token, listing: null, queuedOffline: true });
        return;
      }
      setResolving(true);
      try {
        const [passport, verification] = await Promise.all([
          apiClient.getPublicPassport(token),
          apiClient.verifyPublicPassport(token).catch(() => null),
        ]);
        setResult({ type: "passport", token, passport, verification, listing: null });
      } catch (passportErr) {
        if (passportErr?.status === 0) {
          await enqueue("qr_scan", null, { rawText, token }, `Passport QR: ${token.slice(0, 16)}`);
          setResult({ type: "passport", token, passport: null, listing: null, queuedOffline: true });
        } else {
          try {
            const listings = await apiClient.listMarketplace();
            const listing = listings.find(item => item.batch_id === token);
            setResult({ type: "passport", token, passport: null, listing: listing || null });
          } catch (err) {
            if (err?.status === 0) {
              await enqueue("qr_scan", null, { rawText, token }, `Passport QR: ${token.slice(0, 16)}`);
              setResult({ type: "passport", token, passport: null, listing: null, queuedOffline: true });
            } else {
              setResult({ type: "passport", token, passport: null, listing: null, lookupFailed: true });
              setError(passportErr?.message || `Could not check passport or listings: ${err.message}`);
            }
          }
        }
      } finally { setResolving(false); }
      return;
    }
    setResult({ type: "text", value: rawText });
  }

  const trayFields = result?.type === "tray" ? [
    ["Plant", result.data.crop], ["Variety", result.data.variety], ["Growing space", result.data.shed],
    ["Section", result.data.section], ["Batch", result.data.batch], ["Tray", result.data.tray],
    ["Sown", result.data.sowing], ["Planted", result.data.planting],
    ["Seeds in batch", result.data.seeds], ["Trays in batch", result.data.trayCount],
    ["Plants per tray", result.data.trayCapacity], ["Stage at printing", result.data.stage],
  ].filter(([, value]) => value !== null && value !== undefined && value !== "") : [];

  return <div className="space-y-6 pb-8">
    <PageHeader title="Scan a nursery QR" description="Scan a seedling or tray QR code to view the information it contains." breadcrumbs={[{ label: "Home", href: "/" }, { label: "QR scan" }]}/>
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(280px,0.9fr)]">
      <section className="space-y-3 rounded-xl border border-[#E2E8E3] bg-white p-4 sm:p-5">
        <div><h2 className="font-semibold">Scan QR code</h2><p className="mt-1 text-sm text-[#64748B]">Allow camera access, or enter/paste the QR contents below.</p></div>
        <QRScanner autoStart title="Scan a nursery QR code" placeholder="Paste QR contents or passport reference" submitLabel="Show result" onScanData={handleScan}/>
        <p className="text-xs text-[#64748B]">Scanned QR content is not a certification or guarantee. Printed tray details may be a snapshot and can be out of date.</p>
      </section>
      <section aria-live="polite" className="rounded-xl border border-[#E2E8E3] bg-white p-4 sm:p-5">
        <h2 className="font-semibold">Scan result</h2>
        {error && <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {resolving && <p role="status" className="mt-3 text-sm text-[#64748B]">Checking public marketplace listings...</p>}
        {!result && !resolving && !error && <p className="mt-3 rounded-lg border border-dashed border-[#CBD5CE] bg-[#F7F9F7] p-4 text-sm text-[#64748B]">Scan a code to see its result here.</p>}
        {result?.queuedOffline && <p role="status" className="mt-3 rounded-lg border border-[#b9dcc2] bg-[#edf7ed] p-3 text-xs font-medium text-[#0A5030]">Saved to offline sync queue. Live verification will run automatically when back online.</p>}
        {result?.type === "tray" && <div className="mt-3 space-y-3">
          <div className="flex items-center gap-2 rounded-lg bg-[#F2F8F3] p-3 text-sm font-medium text-[#0A5030]"><QrCode size={17}/>Tray label details</div>
          {result.data.sample && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Sample data</p>}
          <dl className="grid gap-3 sm:grid-cols-2">{trayFields.map(([label, value]) => <div key={label}><dt className="text-xs text-[#64748B]">{label}</dt><dd className="mt-1 break-words text-sm font-medium text-[#17251D]">{String(value)}</dd></div>)}</dl>
          <p className="border-t pt-3 text-xs leading-5 text-[#64748B]">These are details recorded when the label was generated. They are not live batch verification.</p>
        </div>}
        {result?.type === "passport" && <div className="mt-3 space-y-3">
          {result.passport ? <>
            <div className={`flex items-center gap-2 rounded-lg p-3 text-sm font-medium ${result.verification?.valid !== false && !result.passport.revoked ? "bg-[#F2F8F3] text-[#0A5030]" : "bg-red-50 text-red-800"}`}>
              {result.verification?.valid !== false && !result.passport.revoked ? <CheckCircle2 size={17}/> : <ShieldAlert size={17}/>}
              {result.passport.revoked ? "Revoked plant passport" : result.verification?.valid === false ? "Passport hash verification failed" : "Verified plant passport"}
            </div>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              {[
                ["Crop", `${result.passport.crop} ${result.passport.variety || ""}`.trim()],
                ["Nursery", result.passport.nursery_name],
                ["Stage", result.passport.growth_stage],
                ["Grade", result.passport.grade],
                ["Plants", result.passport.plant_count],
                ["Seed lot", result.passport.seed_lot?.lot_number || "Not linked"],
              ].map(([label, value]) => <div key={label}><dt className="text-xs text-[#64748B]">{label}</dt><dd className="mt-1 font-medium">{value ?? "—"}</dd></div>)}
            </dl>
            <Link className="inline-block text-sm font-semibold text-[#0A5030] underline" href={`/passport/${encodeURIComponent(result.token)}`}>Open full passport & timeline →</Link>
          </> : <>
            <div className="flex items-center gap-2 rounded-lg bg-[#F7F9F7] p-3 text-sm font-medium text-[#17251D]"><AlertCircle size={17} className="text-[#64748B]"/>Passport reference scanned</div>
            <p className="break-all font-mono text-sm">{result.token}</p>
            {result.listing ? <><div className="flex items-center gap-2 rounded-lg bg-[#F2F8F3] p-3 text-sm font-medium text-[#0A5030]"><QrCode size={17}/>Matching published marketplace listing</div><dl className="grid grid-cols-2 gap-3 text-sm">{[["Crop", result.listing.crop], ["Variety", result.listing.variety], ["Stage", result.listing.growth_stage], ["Listed plants", result.listing.plant_count]].map(([label, value]) => <div key={label}><dt className="text-xs text-[#64748B]">{label}</dt><dd className="mt-1 font-medium">{value ?? "Not listed"}</dd></div>)}</dl><Link className="text-sm font-medium text-[#0A5030] underline" href={`/marketplace?search=${encodeURIComponent(result.listing.crop || "")}`}>View marketplace listing</Link></> : <p className="text-sm text-[#64748B]">{result.lookupFailed ? "Current passports could not be checked. The QR reference alone does not confirm authenticity." : "No matching persisted passport or published listing was found."}</p>}
          </>}
        </div>}
        {result?.type === "text" && <div className="mt-3 space-y-2"><p className="text-sm font-medium">QR contents</p><pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-[#F7F9F7] p-3 text-xs text-[#17251D]">{result.value}</pre><p className="text-xs text-[#64748B]">No supported nursery details were found in this QR code.</p></div>}
      </section>
    </div>
  </div>;
}

function NurseryQRGenerator() {
  const [sheds, setSheds] = useState([]), [batches, setBatches] = useState([]);
  const [shedId, setShedId] = useState(""), [batchId, setBatchId] = useState(""), [tray, setTray] = useState("");
  const [qr, setQr] = useState(""), [url, setUrl] = useState(""), [error, setError] = useState(""), [loading, setLoading] = useState(true);
  useEffect(() => { let active = true; Promise.all([apiClient.listNurserySheds(), apiClient.listNurseryBatches()]).then(([s, b]) => { if (active) { setSheds(s); setBatches(b); const params = new URLSearchParams(window.location.search); const record = b.find(item => item.id === params.get("batch") && item.shed_id === params.get("shed")); const trayNumber = params.get("tray"); if (record) { setShedId(record.shed_id); setBatchId(record.id); if (trayNumber && /^\d+$/.test(trayNumber) && Number(trayNumber) >= 1 && (!record.tray_count || Number(trayNumber) <= record.tray_count)) setTray(trayNumber); } } }).catch(e => { if (active) setError(e.message || "Could not load nursery records."); }).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, []);
  const shed = sheds.find(s => s.id === shedId);
  const options = useMemo(() => batches.filter(b => b.shed_id === shedId), [batches, shedId]);
  const batch = options.find(b => b.id === batchId);
  function clearLabel() { setQr(""); setUrl(""); }
  async function generate(e) {
    e.preventDefault(); if (!shed || !batch || !tray.trim()) return;
    const data = { crop: batch.crop, variety: batch.variety, shed: spaceName(shed), section: batch.section, batch: batch.id, tray: tray.trim(), sowing: batch.sowing_date, planting: batch.planting_date, seeds: batch.seed_quantity, trayCount: batch.tray_count, trayCapacity: batch.plants_per_tray, stage: batch.growth_stage, sample: batch.is_sample };
    const link = `${window.location.origin}/tray-label#${encodeURIComponent(JSON.stringify(data))}`;
    try { const image = await QRCode.toDataURL(link, { width: 400, margin: 2, errorCorrectionLevel: "M" }); setUrl(link); setQr(image); setError(""); } catch { setError("Could not generate the QR code. Try a shorter tray number."); }
  }
  const input = "mt-1 block w-full rounded-lg border border-[#cbd5ce] bg-white px-3 py-2";
  return <div className="space-y-6"><PageHeader title="Generate tray QR labels" description="Choose a growing space and batch, then create a printable label for each tray." breadcrumbs={[{ label: "Home", href: "/" }, { label: "Generate QR" }]}/>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {loading ? <p>Loading nursery records...</p> : <div className="grid gap-6 lg:grid-cols-2"><form onSubmit={generate} className="space-y-4 rounded-xl border bg-white p-5 print:hidden"><h2 className="text-lg font-semibold">Tray details</h2>
      <label className="block text-sm font-medium">Polyhouse or shed<select required className={input} value={shedId} onChange={e => { setShedId(e.target.value); setBatchId(""); clearLabel(); }}><option value="">Select a growing space</option>{sheds.map(s => <option key={s.id} value={s.id}>{spaceName(s)}</option>)}</select></label>
      <label className="block text-sm font-medium">Batch<select required disabled={!shedId} className={input} value={batchId} onChange={e => { setBatchId(e.target.value); setTray(""); clearLabel(); }}><option value="">Select a batch</option>{options.map(b => <option key={b.id} value={b.id}>{b.crop} - {b.variety} - {b.section} - {b.id.slice(0, 8)}{b.is_sample ? " - Sample" : ""}</option>)}</select></label>
      <label className="block text-sm font-medium">{batch?.tray_count ? `Tray number (1-${batch.tray_count})` : "Tray number or name"}<input required type={batch?.tray_count ? "number" : "text"} min={batch?.tray_count ? 1 : undefined} max={batch?.tray_count || undefined} maxLength={batch?.tray_count ? undefined : 80} className={input} value={tray} onChange={e => { setTray(e.target.value); clearLabel(); }} placeholder={batch?.tray_count ? "Enter tray number" : "For example, Tray 01"}/></label>{batch?.tray_count && <p className="text-sm text-slate-600">{batch.tray_count} trays - {batch.plants_per_tray} plants per tray</p>}
      {!sheds.length && <p className="text-sm text-slate-600">Add a growing space and batch in <Link className="text-green-800 underline" href="/seedlings">Seedling batches</Link> first.</p>}
      {shedId && !options.length && <p className="text-sm text-slate-600">No batches found in this growing space.</p>}
      <button className="rounded-lg bg-[#0A5030] px-4 py-2 font-semibold text-white" type="submit">Generate QR label</button><p className="text-xs text-slate-500">The QR contains a snapshot of these details. Generate a new label after changing the batch. Anyone with the code can read it.</p></form>
      {qr && batch && <section className="rounded-xl border bg-white p-5"><div id="tray-print-label" className="mx-auto max-w-sm rounded-lg border border-slate-300 p-4 text-black"><h2 className="text-xl font-bold">{batch.crop} {batch.variety}</h2><p className="text-sm">{spaceName(shed)} - {batch.section}</p><p className="font-semibold">{batch.tray_count ? `Tray ${tray} of ${batch.tray_count}` : tray}</p>{batch.plants_per_tray && <p className="text-sm">Capacity: {batch.plants_per_tray} plants per tray</p>}<p className="break-all text-xs">Batch: {batch.id}</p><p className="text-sm">Sown: {batch.sowing_date} - Seeds: {batch.seed_quantity}</p>{batch.planting_date && <p className="text-sm">Planted: {batch.planting_date}</p>}{batch.is_sample && <p>Sample data</p>}<img src={qr} alt="QR code for tray label" className="mx-auto w-56"/><p className="text-center text-xs">Scan to view tray details</p></div><div className="mt-4 flex flex-wrap gap-3 print:hidden"><button type="button" onClick={() => window.print()} className="rounded-lg bg-[#0A5030] px-4 py-2 font-semibold text-white">Print label</button><a href={url} target="_blank" rel="noreferrer" className="rounded-lg border px-4 py-2 text-sm font-medium">Open scanned view</a></div><p className="mt-3 text-xs text-slate-500 print:hidden">Phones must be able to reach this website. A localhost address only works on this computer.</p></section>}</div>}
    <style jsx global>{`@media print { body * { visibility: hidden !important; } #tray-print-label, #tray-print-label * { visibility: visible !important; } #tray-print-label { position: absolute; left: 0; top: 0; width: 90mm; } }`}</style></div>;
}
