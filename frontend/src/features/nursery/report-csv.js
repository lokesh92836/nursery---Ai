// CSV exports are intended for spreadsheet viewing, not re-import or backup.
export function csvCell(value) {
  if (value == null) return '""';
  let text = typeof value === "object" ? JSON.stringify(value) : String(value);
  // Prevent spreadsheet formula execution in user-entered text while preserving numeric values.
  if (typeof value === "string" && /^[\t\r\n ]*[=+@\-]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}
export function recordsToCsv(groups) {
  const fields = [...new Set(groups.flatMap(group => group.records.flatMap(record => Object.keys(record))))].filter(key => key !== "record_type").sort();
  const columns = ["record_type", ...fields];
  const lines = [columns.map(csvCell).join(",")];
  for (const group of groups) for (const record of group.records) lines.push(columns.map(key => csvCell(key === "record_type" ? group.type : record[key])).join(","));
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
export function csvFilename(name, fallback) {
  const cleaned = String(name || "").trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, "-").replace(/[. ]+$/, "").slice(0, 100);
  const base = cleaned || fallback;
  return /\.csv$/i.test(base) ? base : `${base}.csv`;
}
export function downloadCsv(csv, name) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url; link.download = name; document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
