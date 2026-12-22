import { CROP_SCHEME_MAP } from "./resources";

// Only fields supplied by saved farmer records are used; missing data never creates a match.
export function getSuggestions({ lands = [], plants = [], crops = [], state = "", alerts = [] } = {}) {
  const matches = new Map();
  const add = (ids, reason) => ids.forEach(id => {
    const reasons = matches.get(id) || [];
    if (!reasons.includes(reason)) reasons.push(reason);
    matches.set(id, reasons);
  });

  if (lands.length) add(["pmkisan", "pmfby", "kcc", "nabard"], "You have saved land.");
  if (lands.some(land => String(land.waterSource || "").toLowerCase() === "borewell")) add(["bhuvan", "wris", "cgwb", "pmksy"], "A saved land uses a borewell.");
  if (lands.some(land => String(land.waterSource || "").toLowerCase() === "rainfed")) add(["bhuvan", "pmksy", "pmfby"], "A saved land is rainfed.");
  if (lands.some(land => String(land.waterSource || "").toLowerCase() === "canal")) add(["pmksy"], "A saved land uses canal irrigation.");
  if (lands.some(land => !land.soilValues || Object.values(land.soilValues).every(v => v === null || v === "" || v === undefined))) add(["soil"], "A saved land has no soil values.");
  if (lands.length) add(["rkvy", "atma"], "You have saved land.");

  // Match schemes based on saved crop names
  const allCropNames = [
    ...crops.map(c => String(c.crop || "").toLowerCase()),
    ...plants.map(p => String(p.crop || p.name || "").toLowerCase()),
  ];
  allCropNames.forEach(name => {
    Object.entries(CROP_SCHEME_MAP).forEach(([keyword, ids]) => {
      if (name.includes(keyword)) add(ids, `You grow ${name}.`);
    });
  });

  if (state.trim().toLowerCase() === "andhra pradesh") add(["annadata"], "Your saved state is Andhra Pradesh.");
  if (plants.some(plant => ["stressed", "diseased"].includes(String(plant.status || "").toLowerCase()))) add(["call", "kvk"], "A saved plant is marked stressed or diseased.");
  if (alerts.some(alert => ["heavy rain", "heat"].includes(String(alert.type || "").toLowerCase()))) add(["pmfby", "imd"], "A saved weather alert reports heavy rain or heat.");

  return Array.from(matches, ([id, reasons]) => ({ id, reasons }));
}
