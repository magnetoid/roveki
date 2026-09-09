// Serves the Web Push opt-in snippet. Add to the website AFTER the tracking
// snippet (it reuses roveki_vid / roveki_email so subscriptions link to a contact):
//   <script src="https://<app>/api/push/embed" data-sw="/roveki-push-sw.js" async></script>
// Call window.rovekiPush.subscribe() from your own "Notify me" button, or let the
// snippet soft-ask on the visitor's first click (disable with data-auto="false").
export const dynamic = "force-dynamic";

const SNIPPET = `(function () {
  var s = document.currentScript;
  var BASE = '__BASE__';
  var SW = (s && s.getAttribute('data-sw')) || '/roveki-push-sw.js';
  var AUTO = !(s && s.getAttribute('data-auto') === 'false');
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return;

  function b64ToU8(base64) {
    var pad = '='.repeat((4 - (base64.length % 4)) % 4);
    var b = (base64 + pad).replace(/-/g, '+').replace(/_/g, '/');
    var raw = atob(b); var arr = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
    return arr;
  }
  function ls(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }

  var regP;
  function ready() { if (!regP) regP = navigator.serviceWorker.register(SW); return regP; }

  async function subscribe() {
    var reg = await ready();
    var perm = await Notification.requestPermission();
    if (perm !== 'granted') return false;
    var vapid = await fetch(BASE + '/api/push/vapid').then(function (x) { return x.json(); }).catch(function () { return {}; });
    if (!vapid.publicKey) return false;
    var sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(vapid.publicKey) });
    await fetch(BASE + '/api/push/subscribe', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
      body: JSON.stringify({ subscription: sub.toJSON(), visitorId: ls('roveki_vid'), email: ls('roveki_email') })
    });
    return true;
  }
  async function unsubscribe() {
    var reg = await ready();
    var sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    var j = sub.toJSON() || {};
    await fetch(BASE + '/api/push/unsubscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true, body: JSON.stringify({ endpoint: sub.endpoint, auth: (j.keys || {}).auth }) });
    await sub.unsubscribe();
  }
  window.rovekiPush = { subscribe: subscribe, unsubscribe: unsubscribe, ready: ready };

  // Already granted → keep the subscription fresh (and re-link on this device).
  if (Notification.permission === 'granted') { subscribe().catch(function () {}); }
  // Otherwise soft-ask on the first user gesture (a real click satisfies the prompt gate).
  else if (AUTO && Notification.permission === 'default') {
    document.addEventListener('click', function once() {
      document.removeEventListener('click', once);
      subscribe().catch(function () {});
    }, { once: true, capture: true });
  }
})();`;

import { isPluginEnabled } from "@/lib/plugins";
import { publicBaseUrl } from "@/lib/settings";

export async function GET(req: Request) {
  // Serve push subscribe/unsubscribe/VAPID calls from the brand domain when set
  // (Settings → Domain), else the request origin (gap #19).
  const base = (await publicBaseUrl()) || new URL(req.url).origin;
  if (!(await isPluginEnabled("webpush"))) {
    return new Response("/* web push plugin disabled */", {
      headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-store" },
    });
  }
  return new Response(SNIPPET.replace("__BASE__", base), {
    headers: {
      "content-type": "application/javascript; charset=utf-8",
      "cache-control": "public, max-age=300",
    },
  });
}
