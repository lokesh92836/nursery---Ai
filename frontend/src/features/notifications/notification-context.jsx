"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { apiClient } from "@/lib/api-client";
import { useAuth } from "@/features/auth/auth-context";
import { useLowBandwidth } from "@/features/settings/low-bandwidth";
import { buildNotifications } from "./build-notifications";

const Context = createContext(null);
const sources = { orders: "marketplace orders", alerts: "notifications", spaces: "growing spaces", batches: "batches", seeds: "seed lots", issues: "issues" };
const keyFor = uid => `krishinest_notification_read_v1_${uid}`;
function readSeen(uid) { try { const value = JSON.parse(localStorage.getItem(keyFor(uid)) || "[]"); return Array.isArray(value) ? value.filter(id => typeof id === "string") : []; } catch { return []; } }

export function NotificationProvider({ children }) {
  const { uid, role, user, isAuthenticated, isLoading: authLoading } = useAuth();
  const { lowBandwidth } = useLowBandwidth();
  const currentIdentity = useRef(null);
  currentIdentity.current = `${uid || ""}:${role}:${Boolean(isAuthenticated)}`;
  const [state, setState] = useState({ data: {}, errors: [], loading: false, updated: null });
  const [localSeen, setSeen] = useState([]);
  const [readError, setReadError] = useState("");
  const [identity, setIdentity] = useState(null);
  const supported = isAuthenticated && uid && ["farmer", "nursery"].includes(role);
  const refresh = useCallback(async () => {
    if (!supported) return;
    const requestIdentity = currentIdentity.current;
    const calls = [["orders", apiClient.listMarketplaceOrders()], ["alerts", apiClient.listNotificationAlerts()]];
    if (role === "nursery") calls.push(["spaces", apiClient.listNurserySheds()], ["batches", apiClient.listNurseryBatches()], ["seeds", apiClient.listSeedLots()], ["issues", apiClient.listNurseryIssues()]);
    const results = await Promise.allSettled(calls.map(([, promise]) => promise));
    if (requestIdentity !== currentIdentity.current) return;
    setState(previous => {
      const data = { ...previous.data }, errors = [];
      results.forEach((result, index) => { const name = calls[index][0]; if (result.status === "fulfilled") data[name] = result.value; else errors.push(sources[name]); });
      return { data, errors, loading: false, updated: new Date().toISOString() };
    });
  }, [supported, role]);
  useEffect(() => {
    if (authLoading) return;
    let active = true, pending = false;
    setState({ data: {}, errors: [], loading: Boolean(supported), updated: null });
    setReadError("");
    setSeen(supported ? readSeen(uid) : []); setIdentity(supported ? uid : null);
    if (!supported) return;
    const run = async () => { if (!active || pending) return; pending = true; try { await refresh(); } finally { pending = false; } };
    void run();
    const timer = setInterval(() => { if (!document.hidden) void run(); }, lowBandwidth ? 300000 : 60000);
    const visible = () => { if (!document.hidden) void run(); };
    const storage = event => { if (event.key === keyFor(uid)) setSeen(readSeen(uid)); };
    document.addEventListener("visibilitychange", visible); window.addEventListener("storage", storage);
    return () => { active = false; clearInterval(timer); document.removeEventListener("visibilitychange", visible); window.removeEventListener("storage", storage); };
  }, [uid, role, supported, authLoading, refresh, lowBandwidth]);
  const categoryKeys = { Orders: "orders", Requests: "orders", Planting: "planting", Batches: "planting", Seeds: "seeds", "Growing spaces": "spaces", Issues: "issues", Verification: "orders" };
  const verification = user ? { status: user.verification_status, reason: user.verification_reason, verified: user.verified, updated_at: user.verified_at || user.updated_at } : null;
  const notifications = identity === uid && supported ? buildNotifications({ ...state.data, verification }, role).filter(item => user?.notification_preferences?.[categoryKeys[item.source]] !== false) : [];
  const seen = [...new Set([...localSeen.filter(id => !id.startsWith("alert:")), ...notifications.filter(item => item.serverRead).map(item => item.id)])];
  const markRead = async ids => {
    const derived = ids.filter(id => !id.startsWith("alert:"));
    if (derived.length) setSeen(current => {
      const next = [...new Set([...current, ...derived])].slice(-5000);
      try { localStorage.setItem(keyFor(uid), JSON.stringify(next)); } catch {}
      return next;
    });
    const saved = ids.filter(id => id.startsWith("alert:") && !seen.includes(id));
    if (!saved.length) return;
    const requestIdentity = currentIdentity.current;
    const results = await Promise.allSettled(saved.map(id => apiClient.markNotificationAlertRead(id.slice(6))));
    if (requestIdentity !== currentIdentity.current) return;
    const successful = new Set(saved.filter((_, index) => results[index].status === "fulfilled").map(id => id.slice(6)));
    setState(current => ({ ...current, data: { ...current.data, alerts: (current.data.alerts || []).map(alert => successful.has(alert.id) ? { ...alert, read: true } : alert) } }));
    setReadError(results.some(result => result.status === "rejected") ? "Some notifications could not be marked read. Please try again." : "");
  };
  return <Context.Provider value={{ notifications, seen, markRead, refresh, loading: state.loading, errors: state.errors, readError, updated: state.updated, supported }} >{children}</Context.Provider>;
}
export function useNotifications() { const context = useContext(Context); if (!context) throw new Error("Notifications require a provider."); return context; }
