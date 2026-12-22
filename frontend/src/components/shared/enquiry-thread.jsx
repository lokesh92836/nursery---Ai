"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MessageSquare, Send } from "lucide-react";
import { PhotoPicker } from "@/features/nursery/photo-picker";
import { apiClient } from "@/lib/api-client";

export function EnquiryThread({ threadType, threadId, unreadCount = 0, onRead }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [body, setBody] = useState("");
  const [photoIds, setPhotoIds] = useState([]);
  const [photoUrls, setPhotoUrls] = useState({});
  const [error, setError] = useState("");
  const [unread, setUnread] = useState(unreadCount);
  const onReadRef = useRef(onRead);
  onReadRef.current = onRead;

  useEffect(() => {
    setUnread(unreadCount);
  }, [unreadCount]);

  const loadMessages = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const items = threadType === "orders"
        ? await apiClient.listOrderMessages(threadId)
        : await apiClient.listPlantRequestMessages(threadId);
      setMessages(Array.isArray(items) ? items : []);
      setUnread(0);
      onReadRef.current?.(threadId);
    } catch (err) {
      setError(err?.message || "Could not load enquiry messages.");
    } finally {
      setLoading(false);
    }
  }, [threadId, threadType]);

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next) void loadMessages();
  }

  async function send(event) {
    event.preventDefault();
    if (!body.trim() && !photoIds.length) return;
    setSending(true);
    setError("");
    try {
      const sent = threadType === "orders"
        ? await apiClient.sendOrderMessage(threadId, { body: body.trim(), photo_file_ids: photoIds })
        : await apiClient.sendPlantRequestMessage(threadId, { body: body.trim(), photo_file_ids: photoIds });
      setMessages(old => [...old, sent]);
      setBody("");
      setPhotoIds([]);
    } catch (err) {
      setError(err?.message || "Could not send message.");
    } finally {
      setSending(false);
    }
  }

  async function openPhoto(fileId) {
    try {
      const res = await apiClient.getThreadMessagePhotoUrl(threadType, threadId, fileId);
      setPhotoUrls(old => ({ ...old, [fileId]: res.signed_url }));
    } catch (err) {
      setError(err?.message || "Photo could not be opened.");
    }
  }

  return (
    <div className="mt-3">
      <button
        type="button"
        onClick={toggle}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[#b9dcc2] bg-white px-3 py-1.5 text-xs font-semibold text-[#0A5030] hover:bg-[#f2f8f3]"
      >
        <MessageSquare size={14} />
        {open ? "Hide enquiry chat" : "Enquiry chat"}
        {unread > 0 && (
          <span className="rounded-full bg-[#0A5030] px-1.5 py-0.5 text-[10px] font-bold text-white">
            {unread}
          </span>
        )}
      </button>

      {open && (
        <div className="mt-3 space-y-3 rounded-xl border border-[#DCEEE3] bg-[#F7FBF7] p-3">
          {error && <p role="alert" className="rounded bg-red-50 p-2 text-xs text-red-800">{error}</p>}
          {loading ? (
            <p className="text-xs text-slate-500">Loading messages...</p>
          ) : !messages.length ? (
            <p className="text-xs text-slate-500">No messages yet. Start an enquiry below.</p>
          ) : (
            <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
              {messages.map((msg) => (
                <div key={msg.id} className="rounded-lg border border-[#E2E8E3] bg-white p-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                    <strong className="text-[#0A5030]">{msg.sender_label}</strong>
                    <span>{msg.created_at ? new Date(msg.created_at).toLocaleString("en-IN") : ""}</span>
                  </div>
                  {msg.body && <p className="mt-1 whitespace-pre-wrap text-slate-800">{msg.body}</p>}
                  {Array.isArray(msg.photo_file_ids) && msg.photo_file_ids.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      {msg.photo_file_ids.map((fid, idx) =>
                        photoUrls[fid] ? (
                          <a key={fid} href={photoUrls[fid]} target="_blank" rel="noreferrer" className="text-[#0A5030] underline">
                            View photo {idx + 1}
                          </a>
                        ) : (
                          <button key={fid} type="button" onClick={() => void openPhoto(fid)} className="text-[#0A5030] underline">
                            Open photo {idx + 1}
                          </button>
                        )
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          <form onSubmit={send} className="space-y-2 border-t border-[#DCEEE3] pt-2">
            <div className="flex gap-2">
              <input
                className="min-w-0 flex-1 rounded-lg border border-[#CBD5CE] bg-white px-2.5 py-1.5 text-xs"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                maxLength={1500}
                placeholder="Write a message about availability, delivery or quality..."
              />
              <button
                type="submit"
                disabled={sending || photoBusy || (!body.trim() && !photoIds.length)}
                className="inline-flex items-center gap-1 rounded-lg bg-[#0A5030] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                <Send size={13} />
                Send
              </button>
            </div>
            <PhotoPicker bucket="seedling-images" ids={photoIds} onChange={setPhotoIds} onBusyChange={setPhotoBusy} />
          </form>
        </div>
      )}
    </div>
  );
}
