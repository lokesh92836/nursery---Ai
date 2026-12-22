export const LOW_BANDWIDTH_KEY = "krishinest_low_bandwidth";

export function readLowBandwidthPreference(storage = typeof window !== "undefined" ? window.localStorage : null) {
  try {
    return storage?.getItem(LOW_BANDWIDTH_KEY) === "true";
  } catch {
    return false;
  }
}

export function writeLowBandwidthPreference(enabled, storage = typeof window !== "undefined" ? window.localStorage : null) {
  try {
    if (enabled) storage?.setItem(LOW_BANDWIDTH_KEY, "true");
    else storage?.removeItem(LOW_BANDWIDTH_KEY);
  } catch {
    // Ignore storage unavailability
  }
}
