"use client";
import { useEffect, useRef, useState } from "react";
import { CloudRain, Droplets, LocateFixed, RefreshCw, Thermometer, Wind } from "lucide-react";
import { ResponsiveContainer, BarChart, Bar, CartesianGrid, XAxis, YAxis, Tooltip, Legend } from "recharts";
import { PageHeader } from "@/components/shared/page-header";
import { WeatherPlaceSearch } from "@/features/weather/weather-place-search";
import { useAuth } from "@/features/auth/auth-context";
import { readForecast, validCoordinates, weatherDescription } from "@/features/weather/weather-data";

const input = "mt-1 w-full rounded-lg border border-[#cbd5ce] bg-white px-3 py-2 text-sm";
const value = (number, unit = "", digits = 0) => Number.isFinite(number) ? `${number.toFixed(digits)}${unit}` : "Not available";
function displayDate(iso) { if (!iso) return ""; const [y,m,d] = iso.split("-").map(Number); return new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(y,m-1,d))); }
function displayTime(iso) { return typeof iso === "string" ? iso.slice(11,16) : "--"; }
export default function WeatherPage() {
  const { user, uid, isLoading } = useAuth();
  const [lat, setLat] = useState(""), [lng, setLng] = useState(""), [location, setLocation] = useState(null), [forecast, setForecast] = useState(null), [reload, setReload] = useState(0), [locationSaved, setLocationSaved] = useState(false);
  const initializedUid = useRef(undefined);
  const [loading, setLoading] = useState(false), [locating, setLocating] = useState(false), [error, setError] = useState(""), [updated, setUpdated] = useState(null);
  useEffect(() => {
    if (isLoading || initializedUid.current === uid) return;
    initializedUid.current = uid;
    setLocation(null); setForecast(null); setLat(""); setLng(""); setLocationSaved(false);
    const storageKey = uid ? `krishinest_weather_location:${uid}` : null;
    try {
      const saved = storageKey ? window.localStorage.getItem(storageKey) : null;
      if (saved) {
        const place = JSON.parse(saved);
        if (validCoordinates(Number(place.lat), Number(place.lng)) && typeof place.label === "string" && place.label.trim()) {
          const restored = { ...place, lat: Number(place.lat), lng: Number(place.lng) };
          setLat(String(restored.lat)); setLng(String(restored.lng)); setLocation(restored); setLocationSaved(true);
          return;
        }
        if (storageKey) window.localStorage.removeItem(storageKey);
      }
    } catch {
      setError("The saved weather location could not be restored.");
    }
    const details = user?.nursery_details, a = details?.latitude, b = details?.longitude;
    if (a != null && b != null && validCoordinates(Number(a), Number(b))) {
      setLat(String(a)); setLng(String(b)); setLocation({ lat: Number(a), lng: Number(b), label: details.nursery_name || "Nursery location" });
    }
  }, [isLoading, uid, user]);
  useEffect(() => { if (!location) return; let active = true; const controller = new AbortController(); setLoading(true); setError(""); setForecast(null); setUpdated(null);
    const params = new URLSearchParams({ latitude: String(location.lat), longitude: String(location.lng), current: "temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,rain,weather_code,wind_speed_10m,wind_gusts_10m", hourly: "temperature_2m,precipitation,precipitation_probability", daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,rain_sum,precipitation_probability_max,wind_speed_10m_max,sunrise,sunset", timezone: "auto", forecast_days: "7" });
    fetch(`https://api.open-meteo.com/v1/forecast?${params}`, { signal: controller.signal }).then(async response => { if (!response.ok) throw new Error("Weather data is unavailable. Try again later."); return response.json(); }).then(data => { if (active) { setForecast(readForecast(data)); setUpdated(Date.now()); } }).catch(err => { if (active && err.name !== "AbortError") setError(err.message || "Could not reach the weather service."); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); }; }, [location, reload]);
  function select(place) {
    if (!validCoordinates(place.lat, place.lng)) { setError("Choose valid coordinates."); return; }
    setLat(String(place.lat)); setLng(String(place.lng)); setLocation(place); setError("");
    if (!uid) { setLocationSaved(false); return; }
    try { window.localStorage.setItem(`krishinest_weather_location:${uid}`, JSON.stringify(place)); setLocationSaved(true); }
    catch { setLocationSaved(false); setError("Weather is shown for this location, but it could not be saved for your next visit."); }
  }
  function submit(event) { event.preventDefault(); if (!lat.trim() || !lng.trim() || !validCoordinates(Number(lat), Number(lng))) { setError("Enter latitude from -90 to 90 and longitude from -180 to 180."); return; } select({ lat: Number(lat), lng: Number(lng), label: "Selected coordinates" }); }
  function useCurrentLocation() { if (!navigator.geolocation) { setError("Location is unavailable in this browser. Search or enter coordinates instead."); return; } setLocating(true); setError(""); navigator.geolocation.getCurrentPosition(position => { setLocating(false); select({ lat: position.coords.latitude, lng: position.coords.longitude, label: "Current device location" }); }, () => { setLocating(false); setError("Could not get your location. Allow location access or use search or coordinates."); }, { timeout: 12000, maximumAge: 300000 }); }
  const current = forecast?.current, today = forecast?.daily[0];
  const stat = (title, content, note, Icon) => <div className="rounded-xl border bg-white p-4"><div className="flex justify-between text-sm text-slate-500">{title}<Icon size={19} className="text-green-800"/></div><p className="mt-2 text-2xl font-bold text-[#0A5030]">{content}</p><p className="mt-1 text-xs text-slate-500">{note}</p></div>;
  return <div className="space-y-6"><PageHeader title="Weather and rainfall" description="Current model conditions and forecasts for a selected location." breadcrumbs={[{ label: "Home", href: "/" }, { label: "Weather" }]}/>
    <section className="rounded-xl border bg-white p-5"><div className="flex flex-wrap justify-between gap-3"><div><h2 className="font-semibold">Choose a location</h2><p className="mt-1 text-sm text-slate-500">Search by place, use your location or enter coordinates.</p>{location && <p className="mt-2 text-xs font-medium text-green-800">{locationSaved ? "Saved location" : "Selected location"}: {location.label}</p>}</div><button type="button" disabled={locating} onClick={useCurrentLocation} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm text-green-800 disabled:opacity-50"><LocateFixed size={16}/>{locating ? "Locating..." : "Use my location"}</button></div><div className="mt-4 grid gap-4 lg:grid-cols-2"><WeatherPlaceSearch onSelect={select} selectedPlace={location}/><form onSubmit={submit} className="flex flex-wrap items-end gap-2"><label className="min-w-28 flex-1 text-xs text-slate-500">Latitude<input className={input} type="number" min="-90" max="90" step="any" required value={lat} onChange={e => setLat(e.target.value)}/></label><label className="min-w-28 flex-1 text-xs text-slate-500">Longitude<input className={input} type="number" min="-180" max="180" step="any" required value={lng} onChange={e => setLng(e.target.value)}/></label><button className="rounded-lg bg-green-900 px-3 py-2 text-sm font-semibold text-white" type="submit">Show weather</button></form></div></section>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}{!location && !loading && <div className="rounded-xl border border-dashed bg-white p-8 text-center text-sm text-slate-500">Choose a location to see weather and rainfall forecasts.</div>}{loading && <p role="status" className="text-sm text-slate-500">Loading weather for {location?.label}...</p>}
    {forecast && current && <><div className="flex flex-wrap items-end justify-between gap-2"><div><p className="text-sm font-medium text-green-800">{location.label}</p><h2 className="mt-1 text-xl font-bold">{weatherDescription(current.weather_code)}</h2><p className="mt-1 text-xs text-slate-500">{location.lat.toFixed(4)}, {location.lng.toFixed(4)} - Model time: {current.time.replace("T", " ")} {forecast.timezoneAbbreviation || forecast.timezone || ""} - Fetched {new Date(updated).toLocaleTimeString()}</p></div><button type="button" onClick={() => setReload(n => n + 1)} className="flex items-center gap-2 rounded-lg border bg-white px-3 py-2 text-sm"><RefreshCw size={15}/>Refresh</button></div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{stat("Temperature", value(current.temperature_2m, " \u00b0C", 1), `Feels like ${value(current.apparent_temperature, " \u00b0C", 1)}`, Thermometer)}{stat("Relative humidity", value(current.relative_humidity_2m, "%"), "Outdoor model estimate", Droplets)}{stat("Wind speed", value(current.wind_speed_10m, " km/h", 1), `Gusts ${value(current.wind_gusts_10m, " km/h", 1)}`, Wind)}{stat("Today's rain forecast", value(today?.rain, " mm", 1), `Maximum hourly precipitation probability ${value(today?.probability, "%")}`, CloudRain)}</div>
    <section className="rounded-xl border bg-white p-5"><h3 className="font-semibold">Current conditions and today</h3><dl className="mt-3 grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">{[["Current precipitation", value(current.precipitation, " mm", 1), Number.isFinite(current.interval) ? `During the previous ${current.interval / 60} minutes` : "Model interval"], ["Today's total precipitation", value(today?.precipitation, " mm", 1), "Forecast: rain, showers and snow"], ["Sunrise / sunset", `${displayTime(today?.sunrise)} / ${displayTime(today?.sunset)}`, forecast.timezoneAbbreviation || forecast.timezone || "Local time"], ["Maximum wind", value(today?.wind, " km/h", 1), "Today's forecast"]].map(([label, amount, note]) => <div key={label}><dt className="text-xs text-slate-500">{label}</dt><dd className="mt-1 font-semibold">{amount}</dd><dd className="mt-1 text-xs text-slate-500">{note}</dd></div>)}</dl></section>
    <section className="rounded-xl border bg-white p-5"><h3 className="font-semibold">Next 24 hours</h3><p className="mt-1 text-sm text-slate-500">Hourly forecast in {forecast.timezone || "the selected location's time zone"}. Precipitation includes rain, showers and snow.</p><div className="mt-4 h-64"><ResponsiveContainer width="100%" height="100%"><BarChart data={forecast.hourly}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="time" tickFormatter={displayTime} minTickGap={20} fontSize={11}/><YAxis unit=" mm" fontSize={11}/><Tooltip labelFormatter={label => String(label).replace("T", " ")} formatter={v => [value(v, " mm", 1), "Precipitation"]}/><Legend/><Bar dataKey="precipitation" name="Precipitation" fill="#1683ad"/></BarChart></ResponsiveContainer></div><div className="mt-4 flex gap-2 overflow-x-auto pb-2">{forecast.hourly.map(hour => <div key={hour.time} className="min-w-24 rounded-lg bg-slate-50 p-3 text-xs"><strong>{displayTime(hour.time)}</strong><p className="mt-1">{value(hour.temperature, " \u00b0C", 1)}</p><p className="mt-1 text-slate-500">{value(hour.probability, "%")} chance</p><p className="text-slate-500">{value(hour.precipitation, " mm", 1)}</p></div>)}</div></section>
    <section className="rounded-xl border bg-white p-5"><h3 className="font-semibold">Seven-day forecast</h3><div className="mt-3 divide-y">{forecast.daily.map(day => <div key={day.date} className="grid gap-2 py-3 text-sm sm:grid-cols-[1fr_1.5fr_1fr_1fr]"><strong>{displayDate(day.date)}</strong><span>{weatherDescription(day.code)}</span><span>{value(day.max, "\u00b0")} / {value(day.min, "\u00b0")}</span><span className="text-blue-800">Rain {value(day.rain, " mm", 1)} - {value(day.probability, "%")} max chance</span></div>)}</div><p className="mt-3 text-xs text-slate-500">Rain totals exclude showers and snowfall; total precipitation includes them. Probability is the maximum hourly probability for the day.</p></section>
    <div className="rounded-lg bg-[#f2f8f3] p-4 text-sm text-[#405349]">These are outdoor weather-model estimates, not measurements inside your polyhouse. Check your growing medium and local conditions before changing irrigation. Forecasts can change.</div><p className="text-xs text-slate-500">Weather data by <a className="underline" href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a>. Location searches use Open-Meteo geocoding.</p></>}
  </div>;
}
