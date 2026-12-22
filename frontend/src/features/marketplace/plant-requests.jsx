"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/shared/page-header";
import { EnquiryThread } from "@/components/shared/enquiry-thread";
import { PhotoPicker } from "@/features/nursery/photo-picker";
import { useAuth } from "@/features/auth/auth-context";
import { apiClient } from "@/lib/api-client";

const fieldClass = "mt-1 w-full rounded-lg border border-[#CBD5CE] bg-white px-3 py-2 text-sm";
const statusLabels = {
  requested: "Awaiting nursery response",
  confirmed: "Confirmed",
  growing: "Growing",
  ready: "Ready",
  delivered: "Delivered",
  rejected: "Declined",
  cancelled: "Cancelled",
};
const nextStatuses = {
  requested: [["confirmed", "Confirm request"], ["rejected", "Decline request"]],
  confirmed: [["growing", "Mark as growing"]],
  growing: [["ready", "Mark ready"]],
  ready: [["delivered", "Mark delivered"]],
};

function RequestPhotos({ requestId, ids }) {
  const [urls, setUrls] = useState({});
  const [error, setError] = useState("");
  async function loadUrl(fileId) {
    try {
      const result = await apiClient.getPlantRequestPhotoUrl(requestId, fileId);
      setUrls(current => ({ ...current, [fileId]: result.signed_url }));
      setError("");
    } catch (err) {
      setError(err.message || "The photo could not be opened.");
    }
  }
  if (!ids?.length) return null;
  return <div className="mt-2 flex flex-wrap gap-2 text-xs">
    {ids.map((id, index) => urls[id]
      ? <a key={id} href={urls[id]} target="_blank" rel="noreferrer" className="text-green-800 underline">View photo {index + 1}</a>
      : <button key={id} type="button" onClick={() => void loadUrl(id)} className="text-green-800 underline">Load photo {index + 1}</button>)}
    {error && <span role="alert" className="text-red-700">{error}</span>}
  </div>;
}

function RequestCard({ item, owner, onUpdate, busy }) {
  const [status, setStatus] = useState(item.status);
  const [message, setMessage] = useState("");
  const [photoIds, setPhotoIds] = useState([]);
  const [photoBusy, setPhotoBusy] = useState(false);
  const canCancel = !owner && item.status === "requested";
  useEffect(() => {
    setStatus(item.status);
  }, [item.id, item.status]);
  async function submitUpdate(event) {
    event.preventDefault();
    const saved = await onUpdate(item, {
      status: status === item.status ? null : status,
      message,
      photo_file_ids: photoIds,
    });
    if (saved) {
      setMessage("");
      setPhotoIds([]);
    }
  }
  return <article className="rounded-xl border border-[#e0eae1] bg-white p-4 sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-xs text-slate-500">Request {item.id.slice(0, 8)} · {new Date(item.created_at).toLocaleDateString("en-IN")}</p>
        <h3 className="mt-1 font-semibold text-[#1b452b]">{item.crop}{item.variety ? ` · ${item.variety}` : ""}</h3>
        <p className="mt-1 text-sm text-slate-600">{Number(item.quantity).toLocaleString()} plants · Needed within {item.needed_within_days} days</p>
      </div>
      <span className="rounded-full bg-[#edf6ed] px-3 py-1 text-xs font-semibold text-[#26683a]">{statusLabels[item.status] || item.status}</span>
    </div>
    <div className="mt-3 grid gap-2 text-sm text-slate-600 sm:grid-cols-2">
      {owner
        ? <p><strong className="text-slate-700">Farmer:</strong> {item.farmer_name}</p>
        : <p><strong className="text-slate-700">Nursery:</strong> {item.nursery_name || "Selected nursery"}</p>}
      {item.notes && <p className="sm:col-span-2"><strong className="text-slate-700">Farmer&apos;s note:</strong> {item.notes}</p>}
    </div>
    {item.updates?.length > 0 && <section className="mt-4 border-t pt-3">
      <h4 className="text-sm font-semibold text-[#244b31]">Progress updates</h4>
      <ol className="mt-2 space-y-3">
        {item.updates.map((update, index) => <li key={`${update.created_at}-${index}`} className="border-l-2 border-[#cfe2d1] pl-3">
          <p className="text-xs font-semibold text-[#315d3b]">{statusLabels[update.status] || "Progress update"} · {new Date(update.created_at).toLocaleString("en-IN")}</p>
          {update.message && <p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">{update.message}</p>}
          <RequestPhotos requestId={item.id} ids={update.photo_file_ids}/>
        </li>)}
      </ol>
    </section>}
    {owner && !["delivered", "rejected", "cancelled"].includes(item.status) && <form onSubmit={submitUpdate} className="mt-4 space-y-3 border-t pt-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium">Progress status
          <select className={fieldClass} value={status} onChange={event => setStatus(event.target.value)}>
            <option value={item.status}>{statusLabels[item.status] || item.status} (no change)</option>
            {(nextStatuses[item.status] || []).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium">Update for farmer
          <textarea className={fieldClass} rows={2} maxLength={1000} value={message} onChange={event => setMessage(event.target.value)} placeholder="Share availability, growing progress, or pickup details"/>
        </label>
      </div>
      <PhotoPicker bucket="seedling-images" ids={photoIds} onChange={setPhotoIds} onBusyChange={setPhotoBusy}/>
      <button disabled={busy || photoBusy || (status === item.status && !message.trim() && !photoIds.length)} className="rounded-lg bg-[#145c36] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Saving..." : "Post progress update"}</button>
    </form>}
    {canCancel && <button type="button" disabled={busy} onClick={() => void onUpdate(item, { status: "cancelled", message: "", photo_file_ids: [] })} className="mt-4 rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 disabled:opacity-50">{busy ? "Updating..." : "Cancel request"}</button>}
    <EnquiryThread
      threadType="plant-requests"
      threadId={item.id}
      unreadCount={owner ? (item.nursery_unread || 0) : (item.farmer_unread || 0)}
    />
  </article>;
}

export function PlantRequestsPage() {
  const { isAuthenticated, isLoading, role, user } = useAuth();
  const owner = isAuthenticated && role === "nursery";
  const [requests, setRequests] = useState([]);
  const [nurseries, setNurseries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [directoryLoading, setDirectoryLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState({ nursery_id: "", crop: "", variety: "", quantity: "", needed_within_days: "", farmer_name: user?.display_name || "", notes: "" });

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [requestResult, directoryResult] = await Promise.allSettled([
        apiClient.listPlantRequests(),
        owner ? Promise.resolve([]) : apiClient.listPlantRequestNurseries(),
      ]);
      const errors = [];
      if (requestResult.status === "fulfilled") {
        setRequests(requestResult.value);
      } else {
        errors.push(requestResult.reason.message || "Unable to load plant requests.");
      }
      if (!owner) {
        if (directoryResult.status === "fulfilled") {
          const availableNurseries = directoryResult.value;
          setNurseries(availableNurseries);
          setForm(current => ({
            ...current,
            farmer_name: current.farmer_name || user?.display_name || "",
            nursery_id: availableNurseries.some(item => item.id === current.nursery_id)
              ? current.nursery_id
              : availableNurseries[0]?.id || "",
          }));
          setDirectoryLoading(false);
        } else {
          errors.push(directoryResult.reason.message || "The nursery directory is unavailable.");
          setDirectoryLoading(false);
        }
      }
      setError(errors.join(" "));
    } catch (err) {
      setError(err.message || "Unable to load plant requests.");
    } finally {
      setLoading(false);
    }
  }, [owner, user?.display_name]);

  useEffect(() => {
    if (!isLoading && isAuthenticated && ["farmer", "nursery"].includes(role)) void load();
  }, [isLoading, isAuthenticated, role, load]);

  async function submitRequest(event) {
    event.preventDefault();
    setBusy("new");
    setError("");
    setNotice("");
    try {
      await apiClient.createPlantRequest({
        request_id: crypto.randomUUID().replaceAll("-", ""),
        ...form,
        quantity: Number(form.quantity),
        needed_within_days: Number(form.needed_within_days),
      });
      setForm(current => ({ ...current, crop: "", variety: "", quantity: "", needed_within_days: "", notes: "" }));
      setNotice("Your plant request was sent to the selected nursery.");
      await load();
    } catch (err) {
      setError(err.message || "The plant request could not be sent.");
    } finally {
      setBusy("");
    }
  }

  async function updateRequest(item, payload) {
    setBusy(item.id);
    setError("");
    setNotice("");
    try {
      const updated = await apiClient.updatePlantRequest(item.id, payload);
      setRequests(current => current.map(request => request.id === item.id ? updated : request));
      setNotice("Plant request progress was updated.");
      return true;
    } catch (err) {
      setError(err.message || "The request could not be updated.");
      return false;
    } finally {
      setBusy("");
    }
  }

  if (isLoading) return <p>Loading plant requests...</p>;
  if (!isAuthenticated || !["farmer", "nursery"].includes(role)) return <div className="space-y-4"><PageHeader title="Plant requests" description="Sign in as a farmer or nursery to use plant requests."/><Link href="/login" className="text-green-800 underline">Sign in</Link></div>;

  return <div className="space-y-6">
    <PageHeader title={owner ? "Farmer plant requests" : "Request plants"} description={owner ? "Review custom plant requests and share nursery progress with farmers." : "Ask a nursery for plants that are not in its current listings, then track the growing progress."} breadcrumbs={[{ label: "Home", href: owner ? "/nursery" : "/farmer" }, { label: "Plant requests" }]}/>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
    {!owner && <form onSubmit={submitRequest} className="space-y-4 rounded-xl border bg-white p-5">
      <div><h2 className="font-semibold text-[#1b452b]">Create a custom plant request</h2><p className="mt-1 text-sm text-slate-500">Choose one nursery, tell them which plant and how many you need, and when you need it.</p></div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm font-medium">Nursery
          <select required className={fieldClass} value={form.nursery_id} onChange={event => setForm({ ...form, nursery_id: event.target.value })}>
            <option value="">{directoryLoading ? "Loading nurseries..." : "Select a nursery"}</option>{nurseries.map(item => <option key={item.id} value={item.id}>{item.name}{item.location ? ` · ${item.location}` : ""}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium">Plant or crop
          <input required maxLength={100} className={fieldClass} value={form.crop} onChange={event => setForm({ ...form, crop: event.target.value })} placeholder="e.g. Mango"/>
        </label>
        <label className="text-sm font-medium">Variety (optional)
          <input maxLength={100} className={fieldClass} value={form.variety} onChange={event => setForm({ ...form, variety: event.target.value })} placeholder="e.g. Alphonso"/>
        </label>
        <label className="text-sm font-medium">Number of plants
          <input required type="number" min="1" max="10000000" step="1" className={fieldClass} value={form.quantity} onChange={event => setForm({ ...form, quantity: event.target.value })}/>
        </label>
        <label className="text-sm font-medium">Needed within (days)
          <input required type="number" min="1" max="3650" step="1" className={fieldClass} value={form.needed_within_days} onChange={event => setForm({ ...form, needed_within_days: event.target.value })} placeholder="e.g. 30"/>
        </label>
        <label className="text-sm font-medium">Your name
          <input required maxLength={120} className={fieldClass} value={form.farmer_name} onChange={event => setForm({ ...form, farmer_name: event.target.value })}/>
        </label>
        <label className="text-sm font-medium sm:col-span-2">Notes for nursery (optional)
          <textarea maxLength={1000} rows={3} className={fieldClass} value={form.notes} onChange={event => setForm({ ...form, notes: event.target.value })} placeholder="Add planting preferences or other details"/>
        </label>
      </div>
      <button disabled={busy === "new" || !nurseries.length} className="rounded-lg bg-[#145c36] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy === "new" ? "Sending..." : "Send plant request"}</button>
      {!directoryLoading && !nurseries.length && <p className="text-sm text-slate-500">No active nursery profiles are available. Try again later.</p>}
    </form>}
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold text-[#1b452b]">{owner ? "Requests for your nursery" : "Your plant requests"}</h2><p className="mt-1 text-sm text-slate-500">{owner ? "Only requests sent to your nursery are shown here." : "Follow each request from nursery confirmation through delivery."}</p></div><button type="button" disabled={loading} onClick={() => void load()} className="rounded-lg border px-3 py-2 text-sm text-green-800 disabled:opacity-50">Refresh</button></div>
      {loading ? <p role="status" className="rounded-lg border bg-white p-5 text-sm text-slate-500">Loading requests...</p> : requests.length ? <div className="space-y-3">{requests.map(item => <RequestCard key={item.id} item={item} owner={owner} busy={busy === item.id} onUpdate={updateRequest}/>)}</div> : <p className="rounded-lg border border-dashed bg-white p-5 text-sm text-slate-500">{owner ? "No farmer requests have been sent to your nursery yet." : "You have not sent any plant requests yet."}</p>}
    </section>
  </div>;
}
