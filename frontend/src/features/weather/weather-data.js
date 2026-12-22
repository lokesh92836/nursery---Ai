export function weatherDescription(code) {
  const codes = { 0: "Clear sky", 1: "Mainly clear", 2: "Partly cloudy", 3: "Overcast", 45: "Fog", 48: "Freezing fog", 51: "Light drizzle", 53: "Drizzle", 55: "Dense drizzle", 56: "Freezing drizzle", 57: "Freezing drizzle", 61: "Light rain", 63: "Rain", 65: "Heavy rain", 66: "Freezing rain", 67: "Heavy freezing rain", 71: "Light snow", 73: "Snow", 75: "Heavy snow", 77: "Snow grains", 80: "Light rain showers", 81: "Rain showers", 82: "Heavy rain showers", 85: "Snow showers", 86: "Heavy snow showers", 95: "Thunderstorm", 96: "Thunderstorm with hail", 99: "Thunderstorm with heavy hail" };
  return codes[code] || "Conditions unavailable";
}
export function validCoordinates(lat, lng) { return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180; }
export function readForecast(data) {
  if (!data?.current || !data?.daily || !data?.hourly || !Array.isArray(data.daily.time) || !Array.isArray(data.hourly.time) || typeof data.current.time !== "string") throw new Error("The weather service returned incomplete data.");
  const d = data.daily, h = data.hourly;
  const daily = d.time.map((date, i) => ({ date, code: d.weather_code?.[i], max: d.temperature_2m_max?.[i], min: d.temperature_2m_min?.[i], rain: d.rain_sum?.[i], precipitation: d.precipitation_sum?.[i], probability: d.precipitation_probability_max?.[i], wind: d.wind_speed_10m_max?.[i], sunrise: d.sunrise?.[i], sunset: d.sunset?.[i] }));
  const currentHour = data.current.time.slice(0,13);
  const hourly = h.time.map((time, i) => ({ time, temperature: h.temperature_2m?.[i], precipitation: h.precipitation?.[i], probability: h.precipitation_probability?.[i] })).filter(row => row.time.slice(0,13) >= currentHour).slice(0,24);
  return { current: data.current, daily, hourly, timezone: data.timezone, timezoneAbbreviation: data.timezone_abbreviation };
}

export function formatWeatherPlace(item) {
  if (!item || typeof item.name !== "string" || !item.name.trim() || !validCoordinates(item.latitude, item.longitude)) return null;
  const parts = [item.name, item.admin2, item.admin1, item.country].filter(part => typeof part === "string" && part.trim());
  return { lat: item.latitude, lng: item.longitude, label: [...new Set(parts)].join(", "), id: item.id };
}
