import { parseCsvRows } from "@/features/nursery/seed-lot-csv";

const definitions = {
  spaces: { required: ["name", "capacity", "sections"], optional: ["structure_type"] },
  batches: { required: ["space", "section", "crop", "variety", "sowing_date", "seed_quantity"], optional: ["batch_name", "seed_lot_id", "germinated_count", "plant_count", "tray_count", "plants_per_tray", "growth_stage", "status", "planting_date", "expected_ready_date", "seasonal_suitability", "notes"] },
};
const normalizeStructureType = value => String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");

export function parseSeedlingCsv(text, type, spaces) {
  const config = definitions[type];
  if (!config) throw new Error("Unknown import type.");
  const rows = parseCsvRows(text.replace(/^\uFEFF/, ""));
  if (!rows.length) throw new Error("The CSV file is empty.");
  const headers = rows[0].cells.map(value => value.trim().toLowerCase().replace(/[\s-]+/g, "_"));
  if (new Set(headers).size !== headers.length) throw new Error("The CSV has duplicate column names.");
  const missing = config.required.filter(name => !headers.includes(name));
  if (missing.length) throw new Error(`Missing required columns: ${missing.join(", ")}.`);
  const unknown = headers.find(name => ![...config.required, ...config.optional].includes(name));
  if (unknown) throw new Error(`Unknown column: ${unknown}.`);
  const errors = [], records = [], names = new Set();
  for (const row of rows.slice(1)) {
    if (row.cells.every(cell => !cell.trim())) continue;
    const prefix = `Row ${row.line}: `;
    if (row.cells.length !== headers.length) { errors.push(`${prefix}expected ${headers.length} columns, found ${row.cells.length}.`); continue; }
    const values = Object.fromEntries(headers.map((key, index) => [key, row.cells[index].trim()]));
    const problems = [];
    const required = (key, max) => { const value = values[key] || ""; if (!value || value.length > max) problems.push(`${key} is required and must be at most ${max} characters`); return value; };
    const integer = (key, minimum, fallback) => { const raw = values[key] || fallback; const number = Number(raw); if (!/^\d+$/.test(String(raw)) || !Number.isSafeInteger(number) || number < minimum || number > 10000000) problems.push(`${key} must be a whole number between ${minimum} and 10000000`); return number; };
    let payload;
    if (type === "spaces") {
      const name = required("name", 120), capacity = integer("capacity", 1, "");
      const sections = (values.sections || "").split("|").map(value => value.trim()).filter(Boolean);
      if (!sections.length || sections.length > 100 || sections.some(value => value.length > 80) || new Set(sections.map(value => value.toLowerCase())).size !== sections.length) problems.push("sections must contain 1 to 100 unique names separated by |");
      const structure_type = normalizeStructureType(values.structure_type || "polyhouse");
      if (!["polyhouse", "shed", "shade_net"].includes(structure_type)) problems.push("structure_type must be polyhouse, shed, or shade_net");
      const key = name.toLowerCase();
      if (names.has(key) || spaces.some(space => space.name.toLowerCase() === key)) problems.push("a growing space with this name already exists");
      names.add(key);
      payload = { name, capacity, sections, structure_type, is_sample: false, photo_file_ids: [] };
    } else {
      const space = required("space", 120), section = required("section", 80), crop = required("crop", 100), variety = required("variety", 100);
      if ((values.batch_name || "").length > 120) problems.push("batch_name must be at most 120 characters");
      const matches = spaces.filter(item => item.id === space || item.name.toLowerCase() === space.toLowerCase());
      const matchedSection = matches[0]?.sections?.find(item => item.trim().toLowerCase() === section.toLowerCase());
      if (matches.length !== 1) problems.push("space must match exactly one existing growing space name or ID");
      else if (matches[0].is_sample) problems.push("choose a live growing space; this space contains sample data");
      else if (!matchedSection) problems.push("section does not exist in the selected growing space");
      const seed_lot_id = (values.seed_lot_id || "").trim() || null;
      if (seed_lot_id && !/^[a-zA-Z0-9_-]{1,80}$/.test(seed_lot_id)) problems.push("seed_lot_id format is invalid");
      const sowing_date = required("sowing_date", 10);
      for (const key of ["sowing_date", "planting_date", "expected_ready_date"]) {
        const date = values[key];
        if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date)) problems.push(`${key} must be a valid YYYY-MM-DD date`);
      }
      const seed_quantity = integer("seed_quantity", 1, ""), germinated_count = integer("germinated_count", 0, "0"), plant_count = integer("plant_count", 0, "0");
      const tray_count = values.tray_count ? integer("tray_count", 1, "") : null, plants_per_tray = values.plants_per_tray ? integer("plants_per_tray", 1, "") : null;
      if ((tray_count === null) !== (plants_per_tray === null)) problems.push("provide both tray_count and plants_per_tray");
      if (tray_count !== null && plants_per_tray !== null && plant_count > tray_count * plants_per_tray) problems.push("plant_count exceeds total tray capacity");
      if (germinated_count > seed_quantity || plant_count > germinated_count) problems.push("plant_count must not exceed germinated_count or seed_quantity");
      const growth_stage = (values.growth_stage || "sown").toLowerCase(), status = (values.status || "active").toLowerCase();
      if (!["sown", "germination", "seedling", "ready"].includes(growth_stage)) problems.push("growth_stage must be sown, germination, seedling, or ready");
      if (!["active", "closed"].includes(status)) problems.push("status must be active or closed");
      if ((values.seasonal_suitability || "").length > 200 || (values.notes || "").length > 2000) problems.push("seasonal_suitability or notes is too long");
      payload = { shed_id: matches[0]?.id || "", section: matchedSection || section, batch_name: values.batch_name || "", crop, variety, sowing_date, planting_date: values.planting_date || null, expected_ready_date: values.expected_ready_date || null, seasonal_suitability: values.seasonal_suitability || "", seed_lot_id, seed_quantity, germinated_count, plant_count, tray_count, plants_per_tray, growth_stage, status, is_sample: false, notes: values.notes || "", photo_file_ids: [] };
    }
    if (problems.length) errors.push(`${prefix}${problems.join("; ")}.`);
    else records.push({ line: row.line, payload });
  }
  return { records, errors };
}

// One row describes a section and, optionally, a batch in that section.
export function parseCombinedSeedlingCsv(text, spaces) {
  const rows = parseCsvRows(text.replace(/^\uFEFF/, ""));
  if (!rows.length) throw new Error("The CSV file is empty.");
  if (rows.length - 1 > 100) throw new Error("A CSV can contain at most 100 rows.");
  const headers = rows[0].cells.map(value => value.trim().toLowerCase().replace(/[\s-]+/g, "_"));
  const allowed = ["space", "structure_type", "capacity", "section", "crop", "variety", "sowing_date", "seed_quantity", ...definitions.batches.optional];
  if (new Set(headers).size !== headers.length) throw new Error("The CSV has duplicate column names.");
  const missing = ["space", "section", "crop", "variety", "sowing_date", "seed_quantity"].filter(key => !headers.includes(key));
  if (missing.length) throw new Error(`Missing required columns: ${missing.join(", ")}.`);
  const unknown = headers.find(key => !allowed.includes(key));
  if (unknown) throw new Error(`Unknown column: ${unknown}.`);
  const groups = new Map(), errors = [];
  let rowCount = 0;
  for (const row of rows.slice(1)) {
    if (row.cells.every(cell => !cell.trim())) continue;
    rowCount += 1;
    if (row.cells.length !== headers.length) { errors.push(`Row ${row.line}: expected ${headers.length} columns, found ${row.cells.length}.`); continue; }
    const values = Object.fromEntries(headers.map((key, index) => [key, row.cells[index].trim()]));
    if (!values.space || values.space.length > 120 || !values.section || values.section.length > 80) { errors.push(`Row ${row.line}: space and section are required.`); continue; }
    const rawKey = values.space.toLowerCase();
    const matches = spaces.filter(space => space.name.toLowerCase() === rawKey || space.id === values.space);
    if (matches.length > 1) { errors.push(`Row ${row.line}: space name is ambiguous.`); continue; }
    if (matches[0]?.is_sample) { errors.push(`Row ${row.line}: choose a live growing space; this space contains sample data.`); continue; }
    const key = matches[0] ? `id:${matches[0].id}` : rawKey;
    if (!groups.has(key)) {
      groups.set(key, { key, name: matches[0]?.name || values.space, existing: matches[0] || null, capacity: "", structureType: "", sections: [], rows: [] });
    }
    const group = groups.get(key);
    for (const [field, property] of [["capacity", "capacity"], ["structure_type", "structureType"]]) {
      const value = field === "structure_type" ? normalizeStructureType(values[field]) : (values[field] || "").toLowerCase();
      if (value && group[property] && group[property] !== value) errors.push(`Row ${row.line}: inconsistent ${field} for ${values.space}.`);
      if (value) group[property] = value;
    }
    const sectionName = group.existing
      ? (group.existing.sections.find(section => section.trim().toLowerCase() === values.section.toLowerCase()) || values.section)
      : values.section;
    const existingMatch = group.sections.find(section => section.toLowerCase() === sectionName.toLowerCase());
    const finalSection = existingMatch || sectionName;
    if (!existingMatch) group.sections.push(finalSection);
    group.rows.push({ line: row.line, values: { ...values, section: finalSection } });
  }
  const newSpaces = [], batchRows = [];
  const escapeCsv = value => `"${String(value ?? "").replace(/"/g, '""')}"`;
  for (const group of groups.values()) {
    const line = group.rows[0].line;
    if (group.existing) {
      if (group.sections.some(section => !group.existing.sections.some(existingSection => existingSection.trim().toLowerCase() === section.toLowerCase()))) errors.push(`Row ${line}: a section is missing from existing space ${group.name}; add it before importing.`);
      if (group.capacity && Number(group.capacity) !== group.existing.capacity) errors.push(`Row ${line}: capacity differs from existing space ${group.name}.`);
      if (group.structureType && group.structureType !== normalizeStructureType(group.existing.structure_type || "shed")) errors.push(`Row ${line}: structure_type differs from existing space ${group.name}.`);
    } else {
      if (!/^\d+$/.test(group.capacity) || Number(group.capacity) < 1 || Number(group.capacity) > 10000000) errors.push(`Row ${line}: a new space needs capacity between 1 and 10000000.`);
      if (group.structureType && !["polyhouse", "shed", "shade_net"].includes(group.structureType)) errors.push(`Row ${line}: structure_type must be polyhouse, shed, or shade_net.`);
      if (group.sections.length > 100 || new Set(group.sections.map(section => section.toLowerCase())).size !== group.sections.length) errors.push(`Row ${line}: sections must be unique and at most 100 per space.`);
      newSpaces.push({ key: group.key, line, payload: { name: group.name, capacity: Number(group.capacity), structure_type: group.structureType || "polyhouse", sections: group.sections, is_sample: false, photo_file_ids: [] } });
    }
    const fake = { id: group.existing?.id || "temporary", name: group.name, sections: group.existing ? group.existing.sections : group.sections, is_sample: false };
    let plants = group.existing?.occupied || 0;
    for (const row of group.rows) {
      const batchFields = ["crop", "variety", "sowing_date", "seed_quantity", ...definitions.batches.optional];
      if (!batchFields.some(fieldKey => row.values[fieldKey])) continue;
      const columns = ["space", "section", ...batchFields];
      const csv = columns.join(",") + "\n" + columns.map(col => escapeCsv(col === "space" ? group.name : row.values[col])).join(",");
      const result = parseSeedlingCsv(csv, "batches", [fake]);
      if (result.errors.length) errors.push(...result.errors.map(error => error.replace(/^Row 2:/, `Row ${row.line}:`)));
      else { const payload = result.records[0].payload; if (payload.status === "active") plants += payload.plant_count; batchRows.push({ line: row.line, spaceKey: group.key, payload }); }
    }
    const capacity = group.existing?.capacity ?? Number(group.capacity);
    if (plants > capacity) errors.push(`Row ${line}: batches exceed the capacity of ${group.name}.`);
  }
  return { newSpaces, batchRows, groups: [...groups.values()], errors, rowCount };
}
