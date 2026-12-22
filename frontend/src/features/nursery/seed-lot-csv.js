const seedCategories = new Set([
  "vegetable",
  "fruit",
  "flower",
  "spice",
  "cereal",
  "pulse",
  "oilseed",
  "medicinal",
  "forest",
  "plantation",
  "other",
]);
const seedFields = new Set([
  "crop",
  "variety",
  "category",
  "supplier",
  "lot_number",
  "quantity",
  "unit",
  "low_stock_threshold",
  "germination_rate",
  "purity_percent",
  "grade",
  "grade_checked_on",
  "grade_notes",
  "expiry_date",
  "notes",
]);
const requiredFields = ["crop", "variety", "category", "quantity"];

export function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  let lineNumber = 1;
  let rowLine = 1;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];

    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else if (character === "\r" || character === "\n") {
        if (character === "\r" && text[index + 1] === "\n") index += 1;
        field += "\n";
        lineNumber += 1;
      } else {
        field += character;
      }
      continue;
    }

    if (character === '"' && field.trim() === "") {
      field = "";
      quoted = true;
    } else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\r" || character === "\n") {
      row.push(field);
      rows.push({ cells: row, line: rowLine });
      row = [];
      field = "";
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      lineNumber += 1;
      rowLine = lineNumber;
    } else {
      field += character;
    }
  }

  if (quoted) throw new Error(`CSV has an unclosed quoted field on line ${rowLine}.`);
  if (field.length || row.length) {
    row.push(field);
    rows.push({ cells: row, line: rowLine });
  }

  return rows.filter(({ cells }) => cells.some((cell) => cell.trim() !== ""));
}

function parseNumber(value, field, line, errors, { required = false, min = 0, max = 100000000 } = {}) {
  if (value === "") {
    if (required) errors.push(`Row ${line}: ${field} is required.`);
    return null;
  }
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) {
    errors.push(`Row ${line}: ${field} must be a number from ${min} to ${max}.`);
    return null;
  }
  return number;
}

function parseDate(value, field, line, errors) {
  if (!value) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(date.valueOf()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    errors.push(`Row ${line}: ${field} must use YYYY-MM-DD.`);
    return null;
  }
  return value;
}

export function parseSeedLotCsv(text) {
  const rows = parseCsvRows(text.replace(/^\uFEFF/, ""));
  if (!rows.length) throw new Error("The CSV file is empty.");

  const headers = rows[0].cells.map((header) =>
    header.trim().toLowerCase().replace(/[\s-]+/g, "_")
  );
  const duplicates = headers.filter((header, index) => headers.indexOf(header) !== index);
  if (duplicates.length) throw new Error(`Duplicate CSV column: ${duplicates[0]}.`);
  const unknown = headers.find((header) => !seedFields.has(header));
  if (unknown) throw new Error(`Unknown CSV column: ${unknown}.`);
  const missing = requiredFields.filter((field) => !headers.includes(field));
  if (missing.length) {
    throw new Error(`CSV is missing required columns: ${missing.join(", ")}.`);
  }

  const records = [];
  const errors = [];
  for (const row of rows.slice(1)) {
    if (row.cells.length !== headers.length) {
      errors.push(`Row ${row.line}: expected ${headers.length} columns but found ${row.cells.length}.`);
      continue;
    }
    const values = Object.fromEntries(
      headers.map((header, index) => [header, row.cells[index].trim()])
    );
    const rowErrors = [];
    const textValue = (field, maxLength, required = false) => {
      const value = values[field] || "";
      if (required && !value) rowErrors.push(`Row ${row.line}: ${field} is required.`);
      if (value.length > maxLength) {
        rowErrors.push(`Row ${row.line}: ${field} must be at most ${maxLength} characters.`);
      }
      return value;
    };

    const crop = textValue("crop", 100, true);
    const variety = textValue("variety", 100, true);
    const category = textValue("category", 30, true);
    if (category && !seedCategories.has(category)) {
      rowErrors.push(`Row ${row.line}: category must be one of ${[...seedCategories].join(", ")}.`);
    }

    const unit = values.unit || "seeds";
    if (unit !== "seeds" && unit !== "kg") {
      rowErrors.push(`Row ${row.line}: unit must be "seeds" or "kg".`);
    }
    const quantity = parseNumber(values.quantity, "quantity", row.line, rowErrors, { required: true });
    const lowStockThreshold = parseNumber(
      values.low_stock_threshold,
      "low_stock_threshold",
      row.line,
      rowErrors
    );
    const germinationRate = parseNumber(
      values.germination_rate,
      "germination_rate",
      row.line,
      rowErrors,
      { max: 100 }
    );
    const purityPercent = parseNumber(
      values.purity_percent,
      "purity_percent",
      row.line,
      rowErrors,
      { max: 100 }
    );

    if (unit === "seeds" && quantity !== null && !Number.isInteger(quantity)) {
      rowErrors.push(`Row ${row.line}: quantity must be a whole number when unit is seeds.`);
    }
    if (
      unit === "seeds" &&
      lowStockThreshold !== null &&
      !Number.isInteger(lowStockThreshold)
    ) {
      rowErrors.push(`Row ${row.line}: low_stock_threshold must be a whole number when unit is seeds.`);
    }

    const supplier = textValue("supplier", 150);
    const lotNumber = textValue("lot_number", 100);
    const gradeNotes = textValue("grade_notes", 1000);
    const notes = textValue("notes", 1000);
    const grade = values.grade || "ungraded";
    if (!["ungraded", "A", "B", "C"].includes(grade)) {
      rowErrors.push(`Row ${row.line}: grade must be ungraded, A, B, or C.`);
    }
    const gradeCheckedOn =
      grade === "ungraded"
        ? null
        : parseDate(values.grade_checked_on, "grade_checked_on", row.line, rowErrors);
    const expiryDate = parseDate(values.expiry_date, "expiry_date", row.line, rowErrors);
    if (grade !== "ungraded" && !gradeCheckedOn) {
      rowErrors.push(`Row ${row.line}: grade_checked_on is required for graded lots.`);
    }
    if (grade !== "ungraded" && !gradeNotes) {
      rowErrors.push(`Row ${row.line}: grade_notes are required for graded lots.`);
    }

    if (rowErrors.length) {
      errors.push(...rowErrors);
      continue;
    }

    records.push({
      line: row.line,
      payload: {
        crop,
        variety,
        category,
        supplier,
        lot_number: lotNumber,
        quantity,
        unit,
        low_stock_threshold: lowStockThreshold,
        germination_rate: germinationRate,
        purity_percent: purityPercent,
        grade,
        grade_checked_on: gradeCheckedOn,
        grade_notes: grade === "ungraded" ? "" : gradeNotes,
        expiry_date: expiryDate,
        notes,
      },
    });
  }

  return { records, errors };
}
