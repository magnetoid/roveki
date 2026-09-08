/**
 * Remove this device's staff web-push subscription — both server-side (delete the
 * staff_push_subscriptions row by endpoint) and in the browser (PushManager
 * unsubscribe). Best-effort and never throws: it runs on sign-out, where a failure
 * must not block the logout, and in the Settings opt-out toggle.
 *
 * WHY on logout (audit E11): a subscription is keyed to the DEVICE, not the
 * session. Left in place, the next person to use a shared/kiosk browser — or the
 * same person after the account is reassigned — keeps receiving the previous
 * user's assigned-task and inbound-message notifications. Clearing it on logout
 * scopes push to an active session.
 */
export async function unsubscribeThisDevice(): Promise<void> {
  try {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator) || !("PushManager" in window)) {
      return;
    }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    // Tell the server first so the row is gone even if the browser navigates away
    // (keepalive lets the request outlive the page during a logout redirect).
    try {
      await fetch("/api/push/staff/unsubscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ endpoint: sub.endpoint }),
        keepalive: true,
      });
    } catch {
      // Ignore — the browser-side unsubscribe below still stops delivery here.
    }
    await sub.unsubscribe();
  } catch {
    // Best-effort — never block the caller (logout / toggle) on push cleanup.
  }
}
