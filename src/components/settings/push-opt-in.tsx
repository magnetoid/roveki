"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { RiLoader4Line, RiNotification3Line, RiSendPlaneLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { unsubscribeThisDevice } from "@/lib/push/unsubscribe-device";

type State = "unsupported" | "checking" | "off" | "on" | "denied";

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  const arr = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}

/** Per-device staff push opt-in (Settings → Preferences). Notifications from
 * the bell (assigned tasks, inbound messages, approvals…) also arrive as
 * system notifications on every device enabled here — even with the app
 * closed, once it's installed as a PWA. */
export function PushOptIn() {
  const [state, setState] = useState<State>("checking");
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let next: State = "off";
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) next = "unsupported";
      else if (Notification.permission === "denied") next = "denied";
      else {
        try {
          const reg = await navigator.serviceWorker.ready;
          next = (await reg.pushManager.getSubscription()) ? "on" : "off";
        } catch {
          next = "off";
        }
      }
      if (!cancelled) setState(next);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function enable() {
    setBusy(true);
    try {
      const cfg = (await (await fetch("/api/push/vapid")).json()) as { publicKey?: string | null };
      if (!cfg.publicKey) {
        throw new Error("Push isn't set up yet — ask an admin to generate VAPID keys in Settings → Web Push.");
      }
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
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
      setState("on");
      toast.success("Push enabled on this device");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not enable push.");
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    try {
      // Same server-delete + PushManager-unsubscribe used on logout (audit E11).
      await unsubscribeThisDevice();
      setState("off");
      toast.success("Push disabled on this device");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not disable push.");
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    setTesting(true);
    try {
      const res = await fetch("/api/push/staff/test", { method: "POST" });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(d.error ?? "Test failed");
      toast.success("Test sent — check your notifications");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Test failed");
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-medium">
            <RiNotification3Line className="size-4 text-muted-foreground" />
            Push notifications on this device
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Assigned tasks, inbound messages and approvals arrive as system notifications — even when the app is
            closed. Install the app (browser menu → &quot;Install Roveki CRM&quot;) for the full experience. Enable per
            device.
          </p>
          {state === "unsupported" ? (
            <p className="mt-2 text-xs text-amber-600">This browser doesn&apos;t support push notifications.</p>
          ) : null}
          {state === "denied" ? (
            <p className="mt-2 text-xs text-amber-600">
              Notifications are blocked for this site — allow them in your browser&apos;s site settings first.
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {state === "on" ? (
            <>
              <Button type="button" variant="outline" size="sm" onClick={sendTest} disabled={testing}>
                {testing ? <RiLoader4Line className="size-4 animate-spin" /> : <RiSendPlaneLine className="size-4" />}
                Test
              </Button>
              <Button type="button" variant="secondary" size="sm" onClick={disable} disabled={busy}>
                {busy ? <RiLoader4Line className="size-4 animate-spin" /> : null}
                Disable
              </Button>
            </>
          ) : (
            <Button
              type="button"
              size="sm"
              onClick={enable}
              disabled={busy || state === "unsupported" || state === "denied" || state === "checking"}
            >
              {busy ? <RiLoader4Line className="size-4 animate-spin" /> : null}
              Enable
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
