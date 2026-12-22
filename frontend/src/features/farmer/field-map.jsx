"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Expand, Minimize2, RotateCcw } from "lucide-react";

let leafletPromise;
function loadAsset(tag, url) {
  return new Promise((resolve, reject) => {
    const element = document.createElement(tag);
    if (tag === "link") { element.rel = "stylesheet"; element.href = url; }
    else element.src = url;
    const timeout = window.setTimeout(() => { element.remove(); reject(new Error("Map resources timed out.")); }, 12000);
    element.onload = () => { window.clearTimeout(timeout); resolve(); };
    element.onerror = () => { window.clearTimeout(timeout); element.remove(); reject(new Error("Map resources could not be loaded.")); };
    document.head.appendChild(element);
  });
}
function loadLeaflet() {
  if (!leafletPromise) {
    leafletPromise = (async () => {
      for (const root of ["https://unpkg.com/leaflet@1.9.4/dist", "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist"]) {
        try {
          await loadAsset("link", `${root}/leaflet.css`);
          if (!window.L) await loadAsset("script", `${root}/leaflet.js`);
          if (window.L) return window.L;
        } catch { /* Try the other provider. */ }
      }
      throw new Error("The map could not load. Check your connection and try again.");
    })().catch(error => { leafletPromise = null; throw error; });
  }
  return leafletPromise;
}
const EMPTY_LABELS = [];
export function FieldMap({ points, onChange, center, plotLabels = EMPTY_LABELS, readOnly = false }) {
  const node = useRef(null), map = useRef(null), layers = useRef(null), change = useRef(onChange), current = useRef(points);
  const [error, setError] = useState(""), [tileError, setTileError] = useState(false), [ready, setReady] = useState(false), [expanded, setExpanded] = useState(false), [attempt, setAttempt] = useState(0);
  change.current = onChange; current.current = points;
  const fitField = useCallback(() => {
    if (!map.current || !current.current.length) return;
    map.current.invalidateSize();
    map.current.fitBounds(current.current.map(p => [p.lat, p.lng]), { padding: [35, 35], maxZoom: 18 });
  }, []);
  useEffect(() => {
    let alive = true;
    setError(""); setTileError(false); setReady(false);
    loadLeaflet().then(L => {
      if (!alive || !node.current) return;
      const m = L.map(node.current, { zoomControl: true, scrollWheelZoom: true }).setView([20.6, 78.9], 5); map.current = m;
      const imagery = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, attribution: "Tiles © Esri, Maxar, Earthstar Geographics and contributors" }).addTo(m);
      imagery.on("tileerror", () => { if (alive) setTileError(true); });
      imagery.on("load", () => { if (alive) setTileError(false); });
      const names = L.tileLayer("https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, attribution: "Place labels © Esri" }).addTo(m);
      const streets = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, attribution: "Street map © Esri and contributors" });
      streets.on("tileerror", () => { if (alive) setTileError(true); });
      streets.on("load", () => { if (alive) setTileError(false); });
      L.control.layers({ Satellite: imagery, Streets: streets }, { "Place names": names }).addTo(m);
      layers.current = L.layerGroup().addTo(m);
      m.on("click", e => { if (change.current) change.current([...current.current, { lat: e.latlng.lat, lng: e.latlng.lng }]); });
      setReady(true);
      requestAnimationFrame(() => { if (alive) { m.invalidateSize(); if (current.current.length) fitField(); } });
    }).catch(err => { if (alive) setError(err.message); });
    return () => { alive = false; map.current?.remove(); map.current = null; layers.current = null; };
  }, [attempt, fitField]);
  useEffect(() => {
    if (!map.current || !layers.current || !window.L) return;
    const L = window.L, group = layers.current; group.clearLayers();
    if (points.length > 1) L.polyline([...points, ...(points.length > 2 ? [points[0]] : [])].map(p => [p.lat, p.lng]), { color: "#77f4a6", weight: 3 }).addTo(group);
    if (!readOnly) points.forEach((point, index) => {
      const marker = L.marker([point.lat, point.lng], { draggable: true, icon: L.divIcon({ className: "field-corner", html: `<span style="display:block;width:24px;height:24px;background:white;border:3px solid #0A5030;border-radius:50%;text-align:center;font-size:11px;font-weight:bold;line-height:18px">${index + 1}</span>`, iconSize: [24,24], iconAnchor: [12,12] }) }).addTo(group);
      marker.on("dragend", e => { const p = e.target.getLatLng(); change.current?.(current.current.map((old, i) => i === index ? {lat:p.lat,lng:p.lng} : old)); });
    });
    plotLabels.forEach(plot => {
      if (!Number.isFinite(plot.lat) || !Number.isFinite(plot.lng)) return;
      const label = document.createElement("span"); label.textContent = String(plot.label);
      label.style.cssText = "display:block;min-width:80px;transform:translate(-50%,-50%);border-radius:8px;border:1px solid #0A5030;background:white;padding:5px 7px;text-align:center;font-size:11px;font-weight:700;color:#173d28";
      L.marker([plot.lat, plot.lng], { icon: L.divIcon({ className: "plot-crop-label", html: label, iconSize: [0,0] }) }).addTo(group);
    });
  }, [points, ready, plotLabels, readOnly]);
  useEffect(() => { if (center && map.current) map.current.setView([center.lat, center.lng], 17); }, [center, ready]);
  useEffect(() => {
    if (!ready || !node.current) return;
    const update = () => map.current?.invalidateSize();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    observer?.observe(node.current);
    window.addEventListener("resize", update);
    requestAnimationFrame(update);
    return () => { observer?.disconnect(); window.removeEventListener("resize", update); };
  }, [ready, expanded]);
  useEffect(() => {
    if (!expanded) return;
    const handleKey = event => { if (event.key === "Escape") setExpanded(false); };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [expanded]);
  return <div className={expanded ? "fixed inset-0 z-[100] flex flex-col gap-2 bg-white p-3 sm:p-5" : "space-y-2"}>
    <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-medium text-[#173d28]">Satellite map with place names</span><div className="flex gap-2"><button type="button" disabled={!ready || !points.length} onClick={fitField} className="inline-flex items-center gap-1 rounded-lg border bg-white px-3 py-2 text-xs font-medium text-[#0A5030] disabled:opacity-50"><RotateCcw size={14}/>Show land</button><button type="button" onClick={() => setExpanded(value => !value)} className="inline-flex items-center gap-1 rounded-lg border bg-white px-3 py-2 text-xs font-medium text-[#0A5030]">{expanded ? <Minimize2 size={14}/> : <Expand size={14}/>} {expanded ? "Close map" : "Expand map"}</button></div></div>
    <div ref={node} className={expanded ? "z-0 min-h-0 w-full flex-1 rounded-xl border bg-slate-100" : "z-0 h-[360px] w-full rounded-xl border bg-slate-100 sm:h-[460px]"} aria-label={readOnly ? "Satellite map of selected land" : "Satellite map. Tap field corners; drag markers to adjust."}/>
    {!ready && !error && <p role="status" className="text-sm text-slate-500">Loading map...</p>}
    {error && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-red-700"><span>{error}</span><button type="button" className="underline" onClick={() => setAttempt(value => value + 1)}>Retry</button></div>}
    {tileError && <p role="status" className="text-sm text-amber-800">Some map images could not be loaded. Check your connection and zoom again.</p>}
    <p className="text-xs text-slate-500">Use + and - or pinch to zoom; drag to move. {!readOnly && "Tap each corner in order; drag numbered markers to adjust. "}Imagery may be out of date. Area is an estimate, not a survey.</p>
  </div>;
}
