"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Check, LoaderCircle, MapPin, Search, X } from "lucide-react";
import { formatWeatherPlace } from "@/features/weather/weather-data";

export function WeatherPlaceSearch({ onSelect, selectedPlace = null }) {
  const [query, setQuery] = useState(""), [results, setResults] = useState(null), [loading, setLoading] = useState(false), [error, setError] = useState("");
  const [chosen, setChosen] = useState(false);
  const cache = useRef(new Map());
  const inputRef = useRef(null);
  useEffect(() => {
    if (!selectedPlace?.label) return;
    setQuery(selectedPlace.label);
    setChosen(true);
    setResults(null);
  }, [selectedPlace]);
  useEffect(() => {
    const name = query.trim();
    if (chosen || name.length < 3) { setResults(null); setLoading(false); setError(""); return; }
    const controller = new AbortController();
    setResults(null); setError(""); setLoading(true);
    const timer = window.setTimeout(async () => {
      const key = name.toLocaleLowerCase();
      if (cache.current.has(key)) { setResults(cache.current.get(key)); setLoading(false); return; }
      try {
        const params = new URLSearchParams({ name, count: "10", format: "json" });
        const response = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${params}`, { signal: controller.signal });
        if (!response.ok) throw new Error("Could not search locations. Check your connection and try again.");
        const data = await response.json();
        if (data.results != null && !Array.isArray(data.results)) throw new Error("Location search returned an invalid response.");
        const places = (data.results || []).map(formatWeatherPlace).filter(Boolean);
        if (!controller.signal.aborted) { cache.current.set(key, places); setResults(places); }
      } catch (err) { if (!controller.signal.aborted) setError(err.message || "Location search is unavailable. Try again."); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }, 600);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, chosen]);
  return (
    <div className="min-w-0 space-y-2">
      <label className="block text-sm font-semibold text-[#173d28]" htmlFor="weather-place">Search for a location</label>
      <div className="relative">
        <Search size={18} aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#60806b]"/>
        <input ref={inputRef} id="weather-place" type="search" value={query} maxLength={150} autoComplete="off" aria-describedby="weather-search-help" onChange={event => { setQuery(event.target.value); setChosen(false); }} placeholder="City, town or postal code" className="h-11 w-full rounded-lg border border-[#cbded0] bg-[#fbfdfb] pl-10 pr-12 text-sm text-[#17251d] outline-none placeholder:text-slate-400 focus:border-[#0A5030] focus:ring-2 focus:ring-[#0A5030]/15"/>
        {loading ? <LoaderCircle size={17} aria-hidden="true" className="absolute right-3.5 top-1/2 -translate-y-1/2 animate-spin text-[#0A5030]"/> : query ? <button type="button" aria-label="Clear location search" onClick={() => { setQuery(""); setChosen(false); setResults(null); setError(""); inputRef.current?.focus(); }} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-slate-500 hover:bg-[#eaf3ec] hover:text-[#0A5030]"><X size={16}/></button> : null}
      </div>
      {loading && <p role="status" className="text-xs text-[#53685b]">Searching locations...</p>}
      {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
      {results && <div id="weather-location-results" className="overflow-hidden rounded-xl border border-[#d7e7da] bg-white shadow-sm" aria-label="Matching weather locations">
        {results.length ? <><p className="border-b border-[#e7efe9] bg-[#f6faf7] px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-[#647c6c]">Choose a location</p><div className="max-h-60 overflow-y-auto">{results.map((place, index) => <button key={`${place.id}-${index}`} type="button" onClick={() => { setQuery(place.label); setChosen(true); setResults(null); onSelect(place); }} className="group flex min-h-14 w-full items-center gap-3 border-b border-[#edf3ee] px-3 py-2.5 text-left last:border-0 hover:bg-[#f2f8f3] focus-visible:bg-[#f2f8f3] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#0A5030]"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#e8f3ea] text-[#0A5030]"><MapPin size={17}/></span><span className="min-w-0 flex-1"><strong className="block break-words text-sm font-medium text-[#173d28]">{place.label}</strong><span className="mt-0.5 block text-xs text-slate-500">{place.lat.toFixed(4)}, {place.lng.toFixed(4)}</span></span><ArrowUpRight size={16} className="shrink-0 text-[#8aa293] group-hover:text-[#0A5030]"/></button>)}</div></> : <div className="flex items-start gap-3 p-4"><MapPin size={18} className="mt-0.5 shrink-0 text-slate-400"/><div><p className="text-sm font-medium text-slate-700">No locations found</p><p className="mt-1 text-xs text-slate-500">Try a nearby city or a different postal code.</p></div></div>}
      </div>}
    </div>
  );
}
