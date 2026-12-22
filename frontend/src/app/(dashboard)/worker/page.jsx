"use client";
import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ClipboardList, Plus, Sprout, Building2 } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/features/auth/auth-context";
import { apiClient } from "@/lib/api-client";

export default function WorkerDashboardPage() {
  const { isAuthenticated, isLoading, role } = useAuth();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [section, setSection] = useState("Polyhouse A");
  const [dueTime, setDueTime] = useState("09:00 AM");
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState("");

  const allowed = isAuthenticated && ["nursery", "nursery_worker", "super_admin"].includes(role);

  const { data: tasks = [], isLoading: loadingTasks } = useQuery({
    queryKey: ["organizations", "worker-tasks"],
    queryFn: () => apiClient.listWorkerTasks(),
    enabled: allowed,
  });

  const { data: orgs = [] } = useQuery({
    queryKey: ["organizations", "mine"],
    queryFn: () => apiClient.listMyOrganizations(),
    enabled: allowed,
  });

  const addTask = async (e) => {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    setErrMsg("");
    try {
      await apiClient.createWorkerTask({ title: title.trim(), section: section.trim() || "Polyhouse A", due_time: dueTime.trim() || "09:00 AM" });
      setTitle("");
      await queryClient.invalidateQueries({ queryKey: ["organizations", "worker-tasks"] });
    } catch (err) {
      setErrMsg(err?.message || "Could not assign worker task.");
    } finally {
      setBusy(false);
    }
  };

  const toggleTask = async (task) => {
    try {
      await apiClient.updateWorkerTask(task.id, { status: task.status === "Completed" ? "Pending" : "Completed" });
      await queryClient.invalidateQueries({ queryKey: ["organizations", "worker-tasks"] });
    } catch (err) {
      setErrMsg(err?.message || "Could not update task.");
    }
  };

  if (isLoading) return <p className="text-sm text-[#64748B]">Loading worker workspace...</p>;

  if (!allowed) {
    return (
      <div className="rounded-xl border bg-white p-6 space-y-2">
        <h1 className="font-semibold text-[#17251D]">Nursery Worker or Owner Sign-In Required</h1>
        <p className="text-sm text-[#64748B]">Sign in as a Nursery Worker or Nursery Owner to view assigned horticultural tasks.</p>
        <Link href="/login" className="inline-block text-sm font-medium text-[#0A5030] underline">Sign in</Link>
      </div>
    );
  }

  const completed = tasks.filter((t) => t.status === "Completed").length;
  const primaryOrg = orgs[0];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Worker Daily Nursery Workspace"
        description="Complete assigned polyhouse misting, pro-tray scouting, and quality logging tasks synced with your nursery organization."
        breadcrumbs={[{ label: "Home", href: "/" }, { label: "Worker Tasks" }]}
        actions={
          <Button asChild variant="outline">
            <Link href="/ai/plant-scan">AI Plant Scan</Link>
          </Button>
        }
      />

      {errMsg && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{errMsg}</p>}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label="Assigned Organization" value={primaryOrg?.name || "Primary Nursery"} hint={`${orgs.length} linked org(s)`} icon={Building2} />
        <StatCard label="Live Tasks Completed" value={`${completed} / ${tasks.length}`} hint="Persisted in Firestore" icon={ClipboardList} />
        <StatCard label="Total Org Active Plants" value={(primaryOrg?.consolidated_kpis?.active_plants || 0).toLocaleString()} hint="Live branch summary" icon={Sprout} />
      </div>

      {role === "nursery" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Assign Nursery Worker Task</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={addTask} className="grid gap-3 sm:grid-cols-[1fr_180px_140px_auto]">
              <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Flush cocopeat benches & log germination" required />
              <Input value={section} onChange={(e) => setSection(e.target.value)} placeholder="Section (Polyhouse B2)" />
              <Input value={dueTime} onChange={(e) => setDueTime(e.target.value)} placeholder="Due time" />
              <Button type="submit" disabled={busy}>
                <Plus className="h-4 w-4" />
                {busy ? "Adding..." : "Assign Task"}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Assigned Nursery Tasks</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {loadingTasks ? (
            <p className="text-sm text-[#64748B]">Loading tasks...</p>
          ) : tasks.length === 0 ? (
            <p className="text-sm text-[#64748B]">No live worker tasks assigned yet.</p>
          ) : (
            tasks.map((task) => {
              const done = task.status === "Completed";
              return (
                <div key={task.id} className="flex flex-col justify-between gap-3 rounded-[10px] border border-[#E2E8E3] p-4 sm:flex-row sm:items-center">
                  <div className="space-y-1">
                    <p className={`text-sm font-medium ${done ? "line-through text-[#64748B]" : "text-[#17251D]"}`}>{task.title}</p>
                    <p className="text-xs text-[#64748B]">{task.section} · Due {task.due_time}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge label={task.status} tone={done ? "success" : "warning"} />
                    <Button size="sm" variant={done ? "outline" : "default"} onClick={() => void toggleTask(task)}>
                      <CheckCircle2 className="h-4 w-4" />
                      {done ? "Reopen" : "Mark done"}
                    </Button>
                  </div>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>
    </div>
  );
}
