import { parseCsvRows } from "@/features/nursery/seed-lot-csv";

export const CROP_COLUMNS = ["crop", "variety", "status", "planting_date", "expected_date", "quantity", "unit", "source", "stage", "notes"];
const statuses = ["Planned", "Planted", "Harvested", "Failed/Removed"];
const stages = ["Planted", "Established", "Growing", "Flowering/Fruiting", "Harvesting", "Completed"];
function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000-")) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
export function parseCropCsv(text, today) {
  const rows = parseCsvRows(text.replace(/^\uFEFF/, ""));
  if (rows.length < 2) throw new Error("Add a header and at least one crop row.");
  if (rows.length > 101) throw new Error("Import at most 100 crop rows at a time.");
  const headers = rows[0].cells.map(value => value.trim().toLowerCase());
  if (new Set(headers).size !== headers.length || headers.some(header => !CROP_COLUMNS.includes(header))) throw new Error("Headers must be unique and match the template.");
  if (!["crop", "status", "quantity"].every(key => headers.includes(key))) throw new Error("The crop, status and quantity columns are required.");
  return rows.slice(1).map(({ cells, line }) => {
    const errors = [];
    if (cells.length !== headers.length) {
      errors.push("Column count does not match the header.");
      return { line, errors, payload: null };
    }
    const values = Object.fromEntries(headers.map((header, i) => [header, (cells[i] || "").trim()]));
    const status = values.status, quantity = Number(values.quantity), planting = values.planting_date || "", expected = values.expected_date || "";
    const unit = values.unit || "plants", source = values.source || "own seed", stage = values.stage || "";
    if (!values.crop || values.crop.length > 100) errors.push("Crop is required (up to 100 characters).");
    if ((values.variety || "").length > 100 || (values.notes || "").length > 2000) errors.push("Variety or notes exceed the allowed length.");
    if (!statuses.includes(status)) errors.push("Status must be Planned, Planted, Harvested or Failed/Removed.");
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000000) errors.push("Quantity must be a whole number from 1 to 10000000.");
    if (!["plants", "seeds", "trays"].includes(unit)) errors.push("Unit must be plants, seeds or trays.");
    if (!["nursery batch", "other nursery", "own seed"].includes(source)) errors.push("Source must be nursery batch, other nursery or own seed.");
    if (stage && !stages.includes(stage)) errors.push("Stage is not recognised.");
    if (planting && !validDate(planting)) errors.push("Planting date must be a valid YYYY-MM-DD date.");
    if (expected && !validDate(expected)) errors.push("Expected date must be a valid YYYY-MM-DD date.");
    if (status === "Planned" && !expected) errors.push("Planned crops need an expected date.");
    if (status !== "Planned" && (!planting || planting > today)) errors.push("A planted crop needs a planting date that is not in the future.");
    if (["Harvested", "Failed/Removed"].includes(status) && !stage) errors.push("A completed crop needs a stage.");
    return { line, errors, payload: { crop: values.crop, variety: values.variety || "", status, planting_date: planting || null, expected_date: expected || null, quantity, unit, source, stage: stage || null, notes: values.notes || "", revision: 1 } };
  });
}
