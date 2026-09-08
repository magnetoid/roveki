"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { RiNotification3Line, RiLoader4Line, RiCloseLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";

/**
 * Slim one-time banner nudging a signed-in staff member to turn on push
 * notifications ON THIS DEVICE. Rendered under the top bar; renders null unless
 * the browser supports push, permission isn't already denied, this device has
 * no subscription yet, and the user hasn't dismissed it recently. The full
 * enable/disable/test controls live in Settings → Preferences (PushOptIn); this
 * mirrors just the enable path so adoption doesn't depend on people finding it.
 */

const DISMISS_KEY = "staffPushNudgeDismissedAt";
const RESHOW_MS = 14 * 24 * 60 * 60 * 1000; // re-ask at most every 2 weeks

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  const arr = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}

export function StaffPushNudge() {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
        if (Notification.permission === "denied") return; // can't prompt — don't nag
        const reg = await navigator.serviceWorker.ready;
        if (await reg.pushManager.getSubscription()) return; // already on, this device
        const at = Number(localStorage.getItem(DISMISS_KEY) ?? 0);
        if (at && Date.now() - at < RESHOW_MS) return; // dismissed recently
        if (!cancelled) setShow(true);
      } catch {
        /* any probe failure → stay hidden */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function enable() {
    setBusy(true);
    try {
      const cfg = (await (await fetch("/api/push/vapid")).json()) as { publicKey?: string | null };
      if (!cfg.publicKey) throw new Error("Push isn't set up yet — ask an admin to generate keys in Settings → Web Push.");
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setShow(false);
        if (permission === "denied") return;
        throw new Error("Notification permission was not granted.");
      }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(cfg.publicKey),
      });
      const res = await fetch("/api/push/staff/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(sub.toJSON()),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error ?? "Subscription failed.");
      }
      toast.success("Notifications enabled on this device");
      setShow(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not enable notifications.");
    } finally {
      setBusy(false);
    }
  }

  function dismiss() {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      /* ignore storage failures */
    }
    setShow(false);
  }

  if (!show) return null;
  return (
    <div className="flex items-center gap-3 border-b bg-primary/5 px-4 py-2 text-sm md:px-6 print:hidden">
      <RiNotification3Line className="size-4 shrink-0 text-primary" />
      <span className="min-w-0 flex-1 text-muted-foreground">
        Turn on notifications to get new tasks, messages and approvals as popups on this device — even when the app is
        closed.
      </span>
      <Button type="button" size="sm" onClick={enable} disabled={busy} className="shrink-0">
        {busy ? <RiLoader4Line className="size-4 animate-spin" /> : null}
        Enable
      </Button>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss"
        className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-muted"
      >
        <RiCloseLine className="size-4" />
      </button>
    </div>
  );
}
