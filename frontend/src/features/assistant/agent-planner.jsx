"use client";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Sparkles, ShieldAlert, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StatusBadge } from "@/components/shared/status-badge";
import { apiClient } from "@/lib/api-client";
import { QUERY_KEYS, invalidateDomainQueries } from "@/lib/domain-queries";

function randomRequestId32() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function AgentPlanner() {
  const queryClient = useQueryClient();
  const [goal, setGoal] = useState("Prepare for next week's tomato demand, check low seed stock, and review irrigation cycles");
  const [maxPricePct, setMaxPricePct] = useState("15");
  const [activePlan, setActivePlan] = useState(null);
  const [history, setHistory] = useState([]);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [overrides, setOverrides] = useState({});
  const [busy, setBusy] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    apiClient.listAgentPlans().then((items) => {
      if (Array.isArray(items)) setHistory(items);
    }).catch(() => {});
  }, []);

  const createPlan = async (e) => {
    e.preventDefault();
    setBusy(true);
    setStatusMsg("");
    setErrorMsg("");
    try {
      const plan = await apiClient.createAgentPlan({
        goal: goal.trim(),
        max_price_change_pct: Number(maxPricePct) || 15,
      });
      setActivePlan(plan);
      setSelectedIds(new Set((plan.steps || []).map((s) => s.step_id)));
      setOverrides({});
      setHistory((prev) => [plan, ...prev]);
      setStatusMsg(plan.steps?.length ? "Multi-step plan proposed. Review diffs and confirm steps below." : "Nursery state checked — no pending restock or price adjustments needed right now.");
    } catch (err) {
      setErrorMsg(err?.message || "Could not create agent plan.");
    } finally {
      setBusy(false);
    }
  };

  const toggleStep = (sid) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(sid)) next.delete(sid);
      else next.add(sid);
      return next;
    });
  };

  const updateOverride = (sid, field, value) => {
    setOverrides((prev) => ({
      ...prev,
      [sid]: { ...(prev[sid] || {}), [field]: Number(value) },
    }));
  };

  const executeSelected = async () => {
    if (!activePlan || selectedIds.size === 0) return;
    setExecuting(true);
    setErrorMsg("");
    setStatusMsg("");
    try {
      const result = await apiClient.executeAgentPlan(activePlan.id, {
        approved_step_ids: Array.from(selectedIds),
        step_overrides: overrides,
        request_id: randomRequestId32(),
      });
      setActivePlan(result);
      setHistory((prev) => prev.map((p) => (p.id === result.id ? result : p)));
      await invalidateDomainQueries(queryClient, [
        QUERY_KEYS.nurseryBatches,
        QUERY_KEYS.myListings,
        QUERY_KEYS.marketplaceListings,
      ]);
      setStatusMsg(`Plan status: ${result.status}. Approved actions saved & audit-logged.`);
    } catch (err) {
      setErrorMsg(err?.message || "Failed to execute approved steps.");
    } finally {
      setExecuting(false);
    }
  };

  return (
    <Card className="border-[#b9dcc2] bg-[#f9fbf8]">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Sparkles className="h-4 w-4 text-[#0A5030]" />
              Human-Confirmed Agentic Nursery Operations Planner
            </CardTitle>
            <CardDescription>
              Read tools inspect low seed stock, demand forecasts, prices &amp; irrigation; write steps require your checklist approval.
            </CardDescription>
          </div>
          {history.length > 0 && <StatusBadge label={`${history.length} saved plan(s)`} tone="info" />}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={createPlan} className="grid gap-3 md:grid-cols-[1fr_140px_auto] md:items-end">
          <div className="space-y-1">
            <Label htmlFor="agent-goal">Operational Goal</Label>
            <Input id="agent-goal" value={goal} onChange={(e) => setGoal(e.target.value)} required />
          </div>
          <div className="space-y-1">
            <Label htmlFor="agent-max-pct">Price Cap ±%</Label>
            <Input id="agent-max-pct" type="number" min="1" max="30" value={maxPricePct} onChange={(e) => setMaxPricePct(e.target.value)} />
          </div>
          <Button type="submit" disabled={busy}>
            {busy ? "Planning..." : "Generate Plan"}
          </Button>
        </form>

        {errorMsg && (
          <div role="alert" className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
        {statusMsg && (
          <div className="flex items-center gap-2 rounded-lg border border-[#b9dcc2] bg-[#eaf5ec] px-3 py-2 text-xs text-[#0A5030]">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{statusMsg}</span>
          </div>
        )}

        {activePlan && (
          <div className="space-y-3 rounded-xl border border-[#E2E8E3] bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-[#17251D]">Plan Diff Checklist ({activePlan.status})</p>
              <span className="text-[11px] text-[#64748B]">Expires {new Date(activePlan.expires_at).toLocaleString()}</span>
            </div>

            {activePlan.tool_trace?.length > 0 && (
              <p className="text-[11px] text-[#64748B]">Tools read: {activePlan.tool_trace.join(" · ")}</p>
            )}

            <div className="space-y-2.5">
              {(activePlan.steps || []).map((step) => {
                const editableField = step.editable_fields?.[0];
                const defaultVal = editableField ? (step.payload?.[editableField] ?? "") : "";
                return (
                  <div key={step.step_id} className="rounded-lg border border-[#E2E8E3] p-3 text-xs space-y-2">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <label className="flex items-start gap-2 font-semibold text-[#17251D]">
                        <input
                          type="checkbox"
                          disabled={activePlan.status !== "proposed"}
                          checked={selectedIds.has(step.step_id)}
                          onChange={() => toggleStep(step.step_id)}
                        />
                        <span>{step.title}</span>
                      </label>
                      <StatusBadge label={step.status} tone={step.status === "executed" ? "success" : step.status === "failed" ? "danger" : "warning"} />
                    </div>
                    <p className="text-[#405349]">{step.rationale}</p>
                    <div className="grid gap-2 sm:grid-cols-2 rounded bg-[#F7F9F7] p-2 font-mono text-[11px]">
                      <span>Before: {JSON.stringify(step.before)}</span>
                      <span>Proposed: {JSON.stringify(step.after)}</span>
                    </div>
                    {editableField && activePlan.status === "proposed" && (
                      <div className="flex items-center gap-2">
                        <span className="text-[#64748B]">Edit {editableField}:</span>
                        <Input
                          className="h-7 w-32 text-xs"
                          type="number"
                          step="0.01"
                          value={overrides[step.step_id]?.[editableField] ?? defaultVal}
                          onChange={(e) => updateOverride(step.step_id, editableField, e.target.value)}
                        />
                      </div>
                    )}
                    {step.error && <p className="text-red-700 font-medium">{step.error}</p>}
                  </div>
                );
              })}
            </div>

            {activePlan.status === "proposed" && activePlan.steps?.length > 0 && (
              <Button type="button" disabled={executing || selectedIds.size === 0} onClick={() => void executeSelected()}>
                <Play className="h-4 w-4" />
                {executing ? "Executing approved steps..." : `Execute ${selectedIds.size} Approved Step(s)`}
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
