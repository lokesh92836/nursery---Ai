export function detectScriptLanguage(text, fallback = "en") {
  if (typeof text !== "string" || !text.trim()) {
    return ["en", "hi", "te"].includes(fallback) ? fallback : "en";
  }
  const teluguCount = (text.match(/[\u0C00-\u0C7F]/g) || []).length;
  const hindiCount = (text.match(/[\u0900-\u097F]/g) || []).length;
  const latinCount = (text.match(/[A-Za-z]/g) || []).length;

  if (teluguCount > hindiCount && teluguCount > 0) return "te";
  if (hindiCount > teluguCount && hindiCount > 0) return "hi";
  if (latinCount > 0) return "en";
  return ["en", "hi", "te"].includes(fallback) ? fallback : "en";
}

export function speechLocaleFor(language) {
  return ({ en: "en-IN", hi: "hi-IN", te: "te-IN", ta: "ta-IN", kn: "kn-IN" })[language] || "en-IN";
}
