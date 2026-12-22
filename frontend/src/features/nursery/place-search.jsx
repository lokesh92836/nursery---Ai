"use client";

import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";

export function formatPlace(feature) {
  const props = feature?.properties || {};
  const coordinates = feature?.geometry?.coordinates;
  if (!Array.isArray(coordinates) || coordinates.length < 2) return null;
  const [lng, lat] = coordinates;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 85 || Math.abs(lng) > 180) return null;
  const address = [props.name, props.street, props.city || props.town || props.village, props.district, props.state, props.country].filter(value => typeof value === "string" && value.trim());
  const label = [...new Set(address)].join(", ");
  return label ? { label, lat, lng } : null;
}

export function PlaceSearch({ onSelect }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  async function search(event) {
    event.preventDefault();
    const text = query.trim();
    request.current?.abort();
    if (text.length < 3) { setResults(null); setError("Enter at least 3 characters to search."); setLoading(false); return; }
    const controller = new AbortController(); request.current = controller;
    setLoading(true); setError(""); setResults(null);
    try {
      const params = new URLSearchParams({ q: text, limit: "8" });
      const response = await fetch(`https://photon.komoot.io/api/?${params}`, { signal: controller.signal });
      if (!response.ok) throw new Error("Place search is temporarily unavailable. Try again or enter coordinates below.");
      const data = await response.json();
      if (!Array.isArray(data.features)) throw new Error("Place search returned an unexpected response. Try again.");
      if (!controller.signal.aborted) setResults(data.features.map(formatPlace).filter(Boolean));
    } catch (err) {
      if (!controller.signal.aborted) setError(err.message || "Place search is unavailable. Check your connection or enter coordinates below.");
    } finally { if (!controller.signal.aborted) { setLoading(false); request.current = null; } }
  }
  return <div className="space-y-2"><form onSubmit={search} className="flex gap-2"><label className="min-w-0 flex-1 text-xs text-slate-500">Search for a place<input type="search" maxLength={200} value={query} onChange={e => setQuery(e.target.value)} placeholder="Village, town or address" className="mt-1 w-full rounded-lg border border-[#d8e4da] px-3 py-2 text-sm"/></label><button type="submit" disabled={loading} className="mt-4 flex items-center gap-1 rounded-lg bg-[#0A5030] px-3 py-2 text-sm font-medium text-white disabled:opacity-50"><Search size={15}/>{loading ? "Searching..." : "Search"}</button></form>
    {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
    {results && <div aria-live="polite" className="overflow-hidden rounded-lg border">{results.length ? results.map((place, index) => <button type="button" key={`${place.lat}-${place.lng}-${index}`} onClick={() => { onSelect(place); setQuery(place.label); setResults(null); setError(""); }} className="block w-full border-b px-3 py-2 text-left text-sm hover:bg-green-50 last:border-b-0"><span className="block font-medium text-[#173d28]">{place.label}</span><span className="text-xs text-slate-500">{place.lat.toFixed(5)}, {place.lng.toFixed(5)}</span></button>) : <p className="p-3 text-sm text-slate-500">No places found. Try a nearby town or a more complete address.</p>}</div>}
    <p className="text-xs text-slate-500">Search by Photon; map data <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="underline">OpenStreetMap contributors</a>.</p></div>;
}
