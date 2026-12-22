"use client";

import { useState } from "react";
import { apiClient, uploadFileViaBackend } from "@/lib/api-client";

export function PhotoLinks({ ids = [] }) {
  const [urls, setUrls] = useState({}); const [error, setError] = useState("");
  if (!ids.length) return null;
  async function open(id) { try { const result = await apiClient.getDownloadUrl(id); setUrls(old => ({ ...old, [id]: result.signed_url })); setError(""); } catch (e) { setError(e.message || "Unable to open photo."); } }
  return <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">{ids.map((id, i) => urls[id] ? <a key={id} className="text-[#0A5030] underline" href={urls[id]} target="_blank" rel="noreferrer">Open photo {i + 1}</a> : <button key={id} className="text-[#0A5030] underline" type="button" onClick={() => void open(id)}>View photo {i + 1}</button>)}{error && <span role="alert" className="text-red-700">{error}</span>}</div>;
}

export function PhotoPicker({ bucket, ids, onChange, onBusyChange }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  async function upload(event) { const file = event.target.files?.[0]; event.target.value = ""; if (!file) return; if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) { setError("Choose a JPEG, PNG, or WebP image under 10 MB."); return; } setBusy(true); onBusyChange?.(true); setError(""); try { const uploaded = await uploadFileViaBackend(bucket, file); onChange([...ids, uploaded.file_id]); } catch (e) { setError(e.message || "Photo upload failed."); } finally { setBusy(false); onBusyChange?.(false); } }
  return <div className="rounded-lg border border-dashed p-4"><label className="block text-sm font-medium">Photos (optional, up to 5)<input className="mt-2 block w-full text-xs" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" disabled={busy || ids.length >= 5} onChange={upload}/></label><p className="mt-1 text-xs text-[#64748B]">{busy ? "Uploading…" : `${ids.length} of 5 attached. Save this form to link uploaded photos.`}</p><PhotoLinks ids={ids}/>{ids.length > 0 && <button className="mt-2 text-xs text-[#0A5030] underline" type="button" onClick={() => onChange(ids.slice(0, -1))}>Remove last photo from this record</button>}{error && <p role="alert" className="mt-2 text-xs text-red-700">{error}</p>}</div>;
}
