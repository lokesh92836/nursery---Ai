export function spaceName(space) {
  return space?.is_sample ? space.name.replace(/^Example\s+(?=(?:polyhouse|shed|shade\s*net)\b)/i, "") : space?.name || "";
}
