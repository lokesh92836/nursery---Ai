"use client";
import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Stethoscope, CheckCircle2, XCircle, BookOpen, Tag, AlertTriangle } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/features/auth/auth-context";
import { apiClient } from "@/lib/api-client";

export default function ExpertDashboardPage() {
  const { isAuthenticated, isLoading, role } = useAuth();
  const queryClient = useQueryClient();
  const [labelEdits, setLabelEdits] = useState({});
  const [notesEdits, setNotesEdits] = useState({});
  const [busyId, setBusyId] = useState("");
  const [feedback, setFeedback] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const allowed = isAuthenticated && (role === "agriculture_expert" || role === "super_admin");

  const { data: queue = [], isLoading: loadingQueue } = useQuery({
    queryKey: ["ml", "expert-reviews"],
    queryFn: () => apiClient.listExpertReviews(),
    enabled: allowed,
  });

  const { data: mlMeta } = useQuery({
    queryKey: ["ml", "models"],
    queryFn: () => apiClient.getMlModels(),
    enabled: isAuthenticated,
  });

  const submitDecision = async (item, decision) => {
    setBusyId(item.id);
    setFeedback("");
    setErrorMsg("");
    try {
      const verifiedLabel = (labelEdits[item.id] ?? item.classifier_label ?? "Verified Horticulture Sample").trim();
      const notes = (notesEdits[item.id] ?? "").trim();
      await apiClient.decideExpertReview(item.id, {
        decision,
        verified_label: verifiedLabel,
        expert_notes: notes,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["ml", "expert-reviews"] }),
        queryClient.invalidateQueries({ queryKey: ["ml", "models"] }),
      ]);
      setFeedback(`Recorded '${decision}' for ${item.subject} (${verifiedLabel}) into active-learning training labels.`);
    } catch (err) {
      setErrorMsg(err?.message || "Could not submit review decision.");
    } finally {
      setBusyId("");
    }
  };

  if (isLoading) return <p className="text-sm text-[#64748B]">Loading expert review workspace...</p>;

  if (!allowed) {
    return (
      <div className="rounded-xl border bg-white p-6 space-y-2">
        <h1 className="font-semibold text-[#17251D]">Agriculture Expert Access Required</h1>
        <p className="text-sm text-[#64748B]">Sign in as an Agriculture Expert or Super Admin to label escalated seedling disease and quality scans.</p>
        <Link href="/login" className="inline-block text-sm font-medium text-[#0A5030] underline">Sign in</Link>
      </div>
    );
  }

  const pendingCount = queue.filter((q) => q.status === "Pending Review").length;
  const labeledCount = mlMeta?.expert_labeled_samples ?? queue.filter((q) => q.active_learning_ready).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Agriculture Expert Review & Active Learning Queue"
        description="Verify low-confidence seedling scans and nursery quality assessments to label training datasets cleanly."
        breadcrumbs={[{ label: "Home", href: "/" }, { label: "Expert Review" }]}
      />

      {errorMsg && (
        <div role="alert" className="flex items-center gap-2 rounded-[10px] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}
      {feedback && (
        <div className="flex items-center gap-2 rounded-[10px] border border-[#b9dcc2] bg-[#f2f8f3] px-4 py-3 text-sm text-[#0A5030]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label="Pending Escalations" value={pendingCount} icon={Stethoscope} />
        <StatCard label="Active-Learning Labels" value={labeledCount} icon={Tag} />
        <StatCard label="Vision Classifier" value={mlMeta?.models?.seedling_vision || "horti-leaf-edge-v2.0"} icon={BookOpen} />
      </div>

      {loadingQueue ? (
        <p className="text-sm text-[#64748B]">Loading escalated scans...</p>
      ) : queue.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-[#64748B]">
            No escalated plant or tray scans are waiting right now. Nurseries and farmers can escalate low-confidence AI scans directly from `/ai/plant-scan` or `/ai/quality`.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {queue.map((item) => (
            <Card key={item.id}>
              <CardHeader className="flex flex-row items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-[#0A5030]">
                    {item.source_type === "quality_assessment" ? "Seedling Quality Assessment" : "Disease / Stress Scan"} · {item.model_version}
                  </p>
                  <CardTitle className="mt-1">{item.subject}</CardTitle>
                </div>
                <StatusBadge
                  label={item.status}
                  tone={item.status === "Approved" ? "success" : item.status === "Corrected Label" ? "info" : item.status === "Revision Requested" ? "danger" : "warning"}
                />
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="rounded-[10px] border border-[#E2E8E3] bg-[#F7F9F7] p-3 text-sm space-y-1">
                  <p className="text-xs font-semibold text-[#17251D]">
                    Classifier prediction: {item.classifier_label} ({Math.round((item.classifier_confidence || 0) * 100)}% confidence)
                  </p>
                  <p className="text-xs text-[#405349]">{item.ai_draft}</p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Input
                    value={labelEdits[item.id] ?? item.verified_label ?? item.classifier_label ?? ""}
                    onChange={(e) => setLabelEdits((p) => ({ ...p, [item.id]: e.target.value }))}
                    placeholder="Verified pathology / horticulture label"
                  />
                  <Input
                    value={notesEdits[item.id] ?? item.expert_notes ?? ""}
                    onChange={(e) => setNotesEdits((p) => ({ ...p, [item.id]: e.target.value }))}
                    placeholder="Expert management notes (shared with grower)"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={busyId === item.id} onClick={() => void submitDecision(item, "approved")}>
                    <CheckCircle2 className="h-4 w-4" />
                    Approve Prediction
                  </Button>
                  <Button size="sm" variant="secondary" disabled={busyId === item.id} onClick={() => void submitDecision(item, "corrected")}>
                    <Tag className="h-4 w-4" />
                    Save Corrected Label
                  </Button>
                  <Button size="sm" variant="outline" disabled={busyId === item.id} onClick={() => void submitDecision(item, "revision_requested")}>
                    <XCircle className="h-4 w-4" />
                    Request Reshoot
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
