import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const voiceSource = await readFile(new URL("../src/features/assistant/voice-utils.js", import.meta.url), "utf8");
const { detectScriptLanguage, speechLocaleFor } = await import(
  `data:text/javascript;base64,${Buffer.from(voiceSource).toString("base64")}`
);

test("detectScriptLanguage auto-detects Telugu, Hindi, and English transcripts", () => {
  assert.equal(detectScriptLanguage("నా నర్సరీ బ్యాచ్ స్థితి ఏమిటి?", "en"), "te");
  assert.equal(detectScriptLanguage("मेरी नर्सरी में टमाटर के पौधे कितने हैं?", "en"), "hi");
  assert.equal(detectScriptLanguage("Show ready tomato seedlings", "te"), "en");
  assert.equal(detectScriptLanguage("   ", "hi"), "hi");
  assert.equal(speechLocaleFor("te"), "te-IN");
  assert.equal(speechLocaleFor("hi"), "hi-IN");
  assert.equal(speechLocaleFor("en"), "en-IN");
});

test("Phase 4 AI pages wire persisted quality history, ready-date estimate, germination preview, and voice-first assistant", async () => {
  const qualityPage = await readFile(new URL("../src/app/(dashboard)/ai/quality/page.jsx", import.meta.url), "utf8");
  assert.ok(qualityPage.includes("listQualityAssessments"));
  assert.ok(qualityPage.includes("LineChart"));
  assert.ok(qualityPage.includes("save: saveResult"));

  const growthPage = await readFile(new URL("../src/app/(dashboard)/ai/growth/page.jsx", import.meta.url), "utf8");
  assert.ok(growthPage.includes("getBatchPrediction"));
  assert.ok(growthPage.includes("Advisory Estimate Only"));
  assert.ok(growthPage.includes("listQualityAssessments"));

  const batchEditor = await readFile(new URL("../src/features/nursery/batch-editor.jsx", import.meta.url), "utf8");
  assert.ok(batchEditor.includes("estimateBatchGermination"));

  const assistantPage = await readFile(new URL("../src/app/(dashboard)/assistant/page.jsx", import.meta.url), "utf8");
  assert.ok(assistantPage.includes("detectScriptLanguage"));
  assert.ok(assistantPage.includes("Send voice automatically") || assistantPage.includes("Hands-free auto-send"));
  assert.ok(assistantPage.includes("citations"));
});
