import { apiClient } from "@/lib/api-client";

const DEVICE_STORAGE_PREFIX = "krishinest_push_device_id";
const FALLBACK_TOKEN_PREFIX = "krishinest_fcm_fallback_token";

function storageKey(prefix) {
  if (typeof window === "undefined") return prefix;
  try {
    const uid = JSON.parse(window.localStorage.getItem("krishinest_ai_auth_tokens") || "null")?.uid;
    return uid ? `${prefix}:${uid}` : prefix;
  } catch {
    return prefix;
  }
}

export function getSavedPushDeviceId() {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(storageKey(DEVICE_STORAGE_PREFIX));
  } catch {
    return null;
  }
}

export function setSavedPushDeviceId(id) {
  if (typeof window === "undefined") return;
  const key = storageKey(DEVICE_STORAGE_PREFIX);
  try {
    if (id) window.localStorage.setItem(key, id);
    else window.localStorage.removeItem(key);
  } catch {
    // ignore storage errors
  }
}

export function pushSupported() {
  return (
    typeof window !== "undefined" &&
    "Notification" in window &&
    "serviceWorker" in navigator
  );
}

async function resolvePushToken() {
  const reg = await navigator.serviceWorker.ready;
  const vapidKey = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY;
  if ("pushManager" in reg) {
    const existing = await reg.pushManager.getSubscription();
    if (existing?.endpoint) {
      return existing.endpoint;
    }
    if (vapidKey) {
      try {
        const sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: vapidKey,
        });
        if (sub?.endpoint) return sub.endpoint;
      } catch {
        // fall through to browser device identifier if PushManager subscription cannot complete in local dev
      }
    }
  }
  let fallback = "";
  try {
    const fallbackKey = storageKey(FALLBACK_TOKEN_PREFIX);
    fallback = window.localStorage.getItem(fallbackKey) || "";
    if (!fallback) {
      fallback = `web-push-${crypto.randomUUID()}`;
      window.localStorage.setItem(fallbackKey, fallback);
    }
  } catch {
    fallback = `web-push-${Date.now()}`;
  }
  return fallback;
}

export async function enableWebPushDevice() {
  if (!pushSupported()) {
    throw new Error("Push notifications are not supported in this browser.");
  }
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error("Notification permission was denied in this browser.");
  }
  const token = await resolvePushToken();
  const device = await apiClient.registerDevice({
    token,
    platform: "web",
    device_name: typeof navigator !== "undefined" ? navigator.platform || "Web browser" : "Web browser",
    user_agent: typeof navigator !== "undefined" ? (navigator.userAgent || "").slice(0, 300) : "",
  });
  setSavedPushDeviceId(device.id);
  return device;
}

export async function disableWebPushDevice(deviceId) {
  const id = deviceId || getSavedPushDeviceId();
  if (id) {
    try {
      await apiClient.unregisterDevice(id);
    } catch (err) {
      if (err?.status !== 404) throw err;
    }
  }
  setSavedPushDeviceId(null);
}
