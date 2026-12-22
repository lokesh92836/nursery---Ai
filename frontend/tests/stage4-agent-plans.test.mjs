import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Stage 4 human-confirmed AgentPlanner is wired into assistant page and apiClient", async () => {
  const plannerSrc = await readFile(new URL("../src/features/assistant/agent-planner.jsx", import.meta.url), "utf8");
  assert.ok(plannerSrc.includes("createAgentPlan"));
  assert.ok(plannerSrc.includes("executeAgentPlan"));
  assert.ok(plannerSrc.includes("approved_step_ids"));

  const assistantSrc = await readFile(new URL("../src/app/(dashboard)/assistant/page.jsx", import.meta.url), "utf8");
  assert.ok(assistantSrc.includes("<AgentPlanner />"));
});
