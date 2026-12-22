"use client";

import { useState } from "react";
import { AlertTriangle, CloudOff, RefreshCw, Trash2, X } from "lucide-react";
import { useOfflineSync } from "@/features/offline/offline-context";

export function SyncStatusBadge() {
  const { online, items, syncing, pendingCount, conflictCount, syncNow, discardItem, retryWithLatestRevision } = useOfflineSync();
  const [open, setOpen] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState("");

  async function handleSyncNow() {
    setSyncFeedback("");
    const result = await syncNow();
    if (result?.deferred?.length) {
      setSyncFeedback("Still pending: could not reach the FastAPI backend. Confirm FastAPI is running on port 8000 and click Sync pending now again.");
    } else if (result?.conflicts?.length) {
      setSyncFeedback("Sync stopped with an error or revision conflict. Review the item details below or discard stale local changes.");
    } else if (result?.synced?.length) {
      setSyncFeedback(`Synced ${result.synced.length} pending item${result.synced.length === 1 ? "" : "s"}.`);
    }
  }

  if (online && pendingCount === 0 && conflictCount === 0) {
    return null;
  }

  const hasConflict = conflictCount > 0;
  const label = hasConflict
    ? `${conflictCount} sync conflict${conflictCount === 1 ? "" : "s"}`
    : !online
      ? pendingCount
        ? `Offline · ${pendingCount} pending`
        : "Offline"
      : `${pendingCount} pending sync`;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`inline-flex h-9 items-center gap-1.5 rounded-[10px] border px-2.5 text-xs font-semibold transition sm:h-10 ${
          hasConflict
            ? "border-red-300 bg-red-50 text-red-800 hover:bg-red-100"
            : !online
              ? "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
              : "border-[#b9dcc2] bg-[#edf7ed] text-[#0A5030] hover:bg-[#dceee3]"
        }`}
        aria-label={label}
      >
        {hasConflict ? (
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        ) : !online ? (
          <CloudOff className="h-3.5 w-3.5 shrink-0" />
        ) : (
          <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${syncing ? "animate-spin" : ""}`} />
        )}
        <span className="hidden sm:inline">{label}</span>
        {(pendingCount > 0 || conflictCount > 0) && (
          <span className="rounded-full bg-white/80 px-1.5 py-0.5 text-[10px] font-bold sm:hidden">
            {pendingCount + conflictCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Offline sync queue"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="w-full max-w-lg rounded-2xl border border-[#dce8dd] bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b pb-3">
              <div>
                <h2 className="text-lg font-semibold text-[#17251D]">Offline sync & conflicts</h2>
                <p className="mt-1 text-xs text-[#64748B]">
                  {online
                    ? "Connection restored. Queued edits and scans can sync with server revision checks."
                    : "You are offline. Changes are stored locally until connectivity returns."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close sync dialog"
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 max-h-72 space-y-3 overflow-y-auto">
              {items.length === 0 ? (
                <p className="rounded-xl border border-dashed p-4 text-center text-sm text-[#64748B]">
                  No pending offline changes.
                </p>
              ) : (
                items.map((item) => (
                  <div
                    key={item.id}
                    className={`rounded-xl border p-3 text-sm ${
                      item.status === "conflict" ? "border-red-200 bg-red-50/60" : "border-[#dce8dd] bg-[#f8fbf8]"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-[#17251D]">{item.label}</p>
                        <p className="text-xs text-[#64748B]">
                          {item.kind} · Queued {new Date(item.createdAt).toLocaleString()}
                        </p>
                      </div>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          item.status === "conflict"
                            ? "bg-red-100 text-red-800"
                            : "bg-[#dceee3] text-[#0A5030]"
                        }`}
                      >
                        {item.status === "conflict" ? "Conflict" : "Pending sync"}
                      </span>
                    </div>
                    {item.error && (
                      <p className="mt-2 rounded bg-white/80 p-2 text-xs text-red-800">{item.error}</p>
                    )}
                    <div className="mt-3 flex flex-wrap gap-2">
                      {item.status === "conflict" && (
                        <button
                          type="button"
                          disabled={!online || syncing}
                          onClick={() => void retryWithLatestRevision(item)}
                          className="rounded-lg bg-[#0A5030] px-2.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                        >
                          {item.targetId && (item.kind === "batch_edit" || item.kind === "seed_edit")
                            ? "Use latest revision & retry"
                            : "Retry sync"}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void discardItem(item.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Discard local
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {syncFeedback && (
              <p role="status" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
                {syncFeedback}
              </p>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
              <button
                type="button"
                disabled={!online || syncing || pendingCount === 0}
                onClick={() => void handleSyncNow()}
                className="inline-flex items-center gap-2 rounded-lg bg-[#0A5030] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`} />
                {syncing ? "Syncing..." : "Sync pending now"}
              </button>
              <button
                type="button"
                onClick={() => { setOpen(false); setSyncFeedback(""); }}
                className="rounded-lg border px-3 py-2 text-sm text-slate-600"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
