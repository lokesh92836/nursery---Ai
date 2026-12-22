"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Activity, CheckCircle2, FileText, Search, ShieldAlert, ShieldCheck, Store, Users, Warehouse, XCircle } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { apiClient } from "@/lib/api-client";
import { useAuth } from "@/features/auth/auth-context";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { DataTable } from "@/components/shared/data-table";
import { DashboardSkeleton } from "@/components/shared/states";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function AdminDashboardPage() {
  const { isAuthenticated, isLoading: authLoading, role } = useAuth();
  const [statusFilter, setStatusFilter] = useState("all");
  const [nurseries, setNurseries] = useState([]);
  const [stats, setStats] = useState(null);
  const [audits, setAudits] = useState([]);
  const [rejectReasons, setRejectReasons] = useState({});
  const [docUrls, setDocUrls] = useState({});
  const [actorFilter, setActorFilter] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [busyId, setBusyId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const { data: health, isLoading: healthLoading } = useQuery({
    queryKey: ["admin-health"],
    queryFn: ({ signal }) => apiClient.healthReady(signal),
    retry: 0,
  });

  const loadAudits = useCallback(async () => {
    try {
      const res = await apiClient.listAdminAuditLogs({
        actor: actorFilter.trim() || undefined,
        action: actionFilter.trim() || undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        limit: 50,
      });
      setAudits(Array.isArray(res) ? res : res?.items || []);
    } catch (err) {
      setError(err?.message || "Could not load audit logs.");
    }
  }, [actorFilter, actionFilter, dateFrom, dateTo]);

  const loadQueue = useCallback(async () => {
    try {
      const queueData = await apiClient.listAdminNurseries(statusFilter);
      setNurseries(Array.isArray(queueData) ? queueData : []);
    } catch (err) {
      setError(err?.message || "Failed to load verification queue.");
    }
  }, [statusFilter]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [queueData, statsData] = await Promise.all([
        apiClient.listAdminNurseries(statusFilter),
        apiClient.getAdminStats(),
        loadAudits(),
      ]);
      setNurseries(Array.isArray(queueData) ? queueData : []);
      setStats(statsData);
    } catch (err) {
      setError(err?.message || "Failed to load admin console data.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, loadAudits]);

  useEffect(() => {
    if (authLoading) return;
    if (!isAuthenticated || role !== "super_admin") {
      setLoading(false);
      return;
    }
    void loadAll();
  }, [authLoading, isAuthenticated, role, loadAll]);

  useEffect(() => {
    if (authLoading || !isAuthenticated || role !== "super_admin") return;
    void loadQueue();
  }, [authLoading, isAuthenticated, role, loadQueue]);

  async function openDocument(publicId, fileId) {
    setError("");
    try {
      const res = await apiClient.getAdminNurseryDocumentUrl(publicId, fileId);
      setDocUrls(cur => ({ ...cur, [`${publicId}:${fileId}`]: res.signed_url }));
      window.open(res.signed_url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setError(err?.message || "Could not open verification document.");
    }
  }

  async function handleDecision(publicId, decision) {
    const reason = (rejectReasons[publicId] || "").trim();
    if (decision === "reject" && !reason) {
      setError("Enter a rejection reason before declining a nursery verification.");
      return;
    }
    setBusyId(publicId);
    setError("");
    setNotice("");
    try {
      const updated = await apiClient.verifyAdminNursery(publicId, { decision, reason });
      setNurseries(cur => statusFilter !== "all" && updated.verification_status !== statusFilter
        ? cur.filter(item => item.public_id !== publicId)
        : cur.map(item => item.public_id === publicId ? updated : item));
      setNotice(`${updated.nursery_name} marked ${updated.verification_status}.`);
      const [nextStats] = await Promise.all([apiClient.getAdminStats(), loadAudits()]);
      setStats(nextStats);
    } catch (err) {
      setError(err?.message || "Could not save verification decision.");
    } finally {
      setBusyId("");
    }
  }

  if (authLoading || healthLoading || loading) {
    return <DashboardSkeleton />;
  }

  if (!isAuthenticated || role !== "super_admin") {
    return (
      <div className="rounded-xl border bg-white p-6 space-y-3">
        <h1 className="text-xl font-bold text-[#17251D]">Super Admin Sign-In Required</h1>
        <p className="text-sm text-[#64748B]">Access to nursery verification, platform analytics, and audit logs is restricted to `super_admin` accounts.</p>
        <Link href="/login" className="inline-block text-sm font-medium text-[#0A5030] underline">Sign in →</Link>
      </div>
    );
  }

  const auditColumns = [
    { key: "actor", header: "Actor", cell: (r) => r.actor_email || r.actor_uid || "—" },
    { key: "action", header: "Action", cell: (r) => <span className="font-mono text-xs">{r.action}</span> },
    { key: "target", header: "Target", cell: (r) => r.target_label || r.target_uid || r.target_public_id || "—" },
    { key: "reason", header: "Reason / Notes", cell: (r) => r.reason || "—" },
    { key: "timestamp", header: "Timestamp", cell: (r) => (r.created_at ? new Date(r.created_at).toLocaleString("en-IN") : "—") },
  ];

  return (
    <div className="space-y-6 pb-8">
      <PageHeader
        title="Platform Admin Console"
        description="Live system readiness, nursery verification queue, platform statistics, and immutable audit logs."
        breadcrumbs={[{ label: "Home", href: "/" }, { label: "Admin Console" }]}
      />

      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {notice && <div role="status" className="rounded-xl border border-[#b9dcc2] bg-[#edf7ed] p-3 text-sm text-[#155b31]">{notice}</div>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard
          label="FastAPI Status"
          value={health?.status ?? "Offline"}
          hint={`Firebase: ${health?.integrations?.firebase ?? "unknown"}`}
          icon={Activity}
        />
        <StatCard
          label="Supabase Storage"
          value={health?.integrations?.supabase_storage ?? "unknown"}
          hint="Private object buckets"
          icon={ShieldCheck}
        />
        <StatCard
          label="Registered Users"
          value={stats?.users_total ?? 0}
          hint={Object.entries(stats?.users_by_role || {}).map(([r, c]) => `${r}: ${c}`).join(" · ") || "No users"}
          icon={Users}
        />
        <StatCard
          label="Nurseries"
          value={`${stats?.nurseries_verified ?? 0} / ${stats?.nurseries_total ?? 0}`}
          hint={`${stats?.nurseries_pending ?? 0} pending review`}
          icon={Warehouse}
        />
        <StatCard
          label="Listings & Orders"
          value={`${stats?.listings_published ?? 0} live`}
          hint={`${stats?.orders_total ?? 0} total orders`}
          icon={Store}
        />
      </div>

      {Array.isArray(stats?.orders_by_month) && stats.orders_by_month.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Marketplace Orders Per Month</CardTitle>
          </CardHeader>
          <CardContent className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.orders_by_month}>
                <CartesianGrid strokeDasharray="3 3"/>
                <XAxis dataKey="month" fontSize={11}/>
                <YAxis allowDecimals={false} fontSize={11}/>
                <Tooltip/>
                <Bar dataKey="count" name="Orders" fill="#0A5030" radius={[4,4,0,0]}/>
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-[#0A5030]" />
            Nursery Verification Queue ({nurseries.length})
          </CardTitle>
          <select
            aria-label="Filter verification queue"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border bg-white px-3 py-1.5 text-sm"
          >
            <option value="all">All statuses</option>
            <option value="pending">Pending review</option>
            <option value="unverified">Unverified</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
          </select>
        </CardHeader>
        <CardContent className="space-y-3">
          {!nurseries.length ? (
            <p className="text-sm text-[#64748B]">No nursery accounts match this verification filter.</p>
          ) : nurseries.map((n) => (
            <article key={n.public_id} className="rounded-xl border border-[#E2E8E3] bg-[#F7F9F7] p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold text-[#17251D]">{n.nursery_name}</h3>
                  <p className="text-xs text-[#64748B]">
                    Owner: {n.owner_name || "—"} · Reg No: <strong className="font-mono text-[#17251D]">{n.registration_number || "Not provided"}</strong>
                  </p>
                  <p className="text-xs text-[#64748B]">{n.location || "Location not recorded"}{n.phone_number ? ` · ${n.phone_number}` : ""}</p>
                </div>
                <StatusBadge
                  label={n.verification_status}
                  tone={n.verified ? "success" : n.verification_status === "rejected" ? "danger" : "warning"}
                />
              </div>

              {n.verification_reason && (
                <p className="rounded bg-white px-3 py-1.5 text-xs text-[#64748B]">
                  Latest note: {n.verification_reason}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-medium text-[#17251D]">Uploaded documents ({n.document_file_ids?.length || 0}):</span>
                {(n.document_file_ids || []).map((fid, idx) => (
                  <button
                    key={fid}
                    type="button"
                    onClick={() => void openDocument(n.public_id, fid)}
                    className="inline-flex items-center gap-1 rounded-md border border-[#b9dcc2] bg-white px-2.5 py-1 font-medium text-[#0A5030] hover:bg-[#edf7ed]"
                  >
                    <FileText size={13}/>
                    {docUrls[`${n.public_id}:${fid}`] ? `Open Doc ${idx + 1}` : `Inspect Doc ${idx + 1}`}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={busyId === n.public_id}
                  onClick={() => void handleDecision(n.public_id, "approve")}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#0A5030] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                >
                  <CheckCircle2 size={14}/> Approve
                </button>
                <input
                  value={rejectReasons[n.public_id] || ""}
                  onChange={(e) => setRejectReasons(cur => ({ ...cur, [n.public_id]: e.target.value }))}
                  placeholder="Rejection reason (required if rejecting)"
                  maxLength={500}
                  className="min-w-[200px] flex-1 rounded-lg border bg-white px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  disabled={busyId === n.public_id}
                  onClick={() => void handleDecision(n.public_id, "reject")}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 disabled:opacity-50"
                >
                  <XCircle size={14}/> Reject
                </button>
              </div>
            </article>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-[#0A5030]" />
            Audit Log Viewer
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_150px_150px_auto]">
            <input
              value={actorFilter}
              onChange={(e) => setActorFilter(e.target.value)}
              placeholder="Filter actor UID or email"
              className="rounded-lg border px-3 py-2 text-xs"
            />
            <input
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              placeholder="Filter action (e.g. nursery.verification)"
              className="rounded-lg border px-3 py-2 text-xs"
            />
            <input
              type="date"
              aria-label="Date from"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="rounded-lg border px-3 py-2 text-xs"
            />
            <input
              type="date"
              aria-label="Date to"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="rounded-lg border px-3 py-2 text-xs"
            />
            <button
              type="button"
              onClick={() => void loadAudits()}
              className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#0A5030] px-4 py-2 text-xs font-semibold text-white"
            >
              <Search size={13}/> Filter logs
            </button>
          </div>
          <DataTable columns={auditColumns} data={audits} keyExtractor={(row) => row.id} />
        </CardContent>
      </Card>
    </div>
  );
}
