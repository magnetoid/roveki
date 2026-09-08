"use client";

import { useEffect } from "react";

/** Registers the app's service worker (/sw.js) — enables install-as-app and
 * staff push. Registration is idempotent; subscription stays opt-in
 * (Settings → Preferences). Renders nothing. */
export function PwaRegister() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // Non-fatal: the app works without a SW (no install/push on this browser).
    });
  }, []);
  return null;
}
