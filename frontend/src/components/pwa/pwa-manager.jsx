"use client";

import { useEffect } from "react";

export function PwaManager() {
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;

    navigator.serviceWorker.register("/sw.js").catch(() => {
      // Ignore registration failure in unsupported or insecure contexts
    });

    const clearApiCache = () => {
      navigator.serviceWorker.controller?.postMessage({ type: "CLEAR_API_CACHE" });
      navigator.serviceWorker.ready
        .then((reg) => reg?.active?.postMessage({ type: "CLEAR_API_CACHE" }))
        .catch(() => {});
      if ("caches" in window) {
        window.caches.keys()
          .then((keys) => Promise.all(keys.filter((k) => k.startsWith("krishinest-api-")).map((k) => window.caches.delete(k))))
          .catch(() => {});
      }
    };
    window.addEventListener("krishinest:session-cleared", clearApiCache);
    return () => window.removeEventListener("krishinest:session-cleared", clearApiCache);
  }, []);

  return null;
}
