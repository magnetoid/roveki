// Serves the website tracking + popup snippet. ONE script tag, no custom theme
// code: it autocaptures page views (incl. SPA route changes), clicks on links &
// buttons, form submits, scroll depth, time on page, and identifies visitors
// from email fields. Product views & checkout are detected generically (JSON-LD
// / URL), with WooCommerce body-classes as a bonus when present.
//   <script src="https://<app>/api/track/embed" data-key="<siteKey>" async></script>
import { isPluginEnabled } from "@/lib/plugins";
import { publicBaseUrl } from "@/lib/settings";

export const dynamic = "force-dynamic";

const SNIPPET = `(function () {
  var s = document.currentScript;
  var KEY = (s && s.getAttribute('data-key')) || '';
  var BASE = '__BASE__';
  if (!KEY) { console.warn('[derma-track] missing data-key on the script tag'); return; }
  try { if (navigator.doNotTrack == '1' || window.doNotTrack == '1') return; } catch (e) {}

  var VID = localStorage.getItem('derma_vid');
  if (!VID) { VID = 'v_' + Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('derma_vid', VID); }
  var EMAIL = localStorage.getItem('derma_email') || null;

  // Plugin-signed hourly token (window.__dermaCrmTrack). Full-page caches freeze
  // the inline copy in the HTML and the CRM only accepts the current hour ±1, so
  // when the copy is stale (cached page / long-lived tab) refresh it from the
  // store's uncacheable admin-ajax endpoint before sending. Pages with NO token
  // (non-WordPress sites, pre-1.7.1 plugin) never probe — events just go unsigned.
  var TK_BUSY = false;
  function tokenBucket() { return Math.floor(Date.now() / 3600000); }
  function tokenFresh(tk) { return tk && tk.ts && Math.abs(Number(tk.tt) - tokenBucket()) <= 1; }
  function withToken(cb) {
    var tk = window.__dermaCrmTrack;
    // While unloading, send immediately — an async refresh would lose the event
    // entirely; a stale token at worst loses just this one under enforcement.
    var hidden = false;
    try { hidden = document.visibilityState === 'hidden'; } catch (e) {}
    if (!tk || tokenFresh(tk) || TK_BUSY || hidden || typeof fetch !== 'function') { cb(); return; }
    TK_BUSY = true;
    try {
      fetch('/wp-admin/admin-ajax.php?action=derma_crm_track_token').then(function (r) { return r.json(); }).then(function (d) {
        if (d && d.ts) { window.__dermaCrmTrack = d; }
        TK_BUSY = false; cb();
      }).catch(function () { TK_BUSY = false; cb(); });
    } catch (e) { TK_BUSY = false; cb(); }
  }
  function post(data) {
    data.visitorId = VID; data.email = EMAIL; data.url = location.href; data.referrer = document.referrer;
    withToken(function () {
      try {
        var TK = window.__dermaCrmTrack;
        if (TK && TK.ts) { data.tt = Number(TK.tt); data.ts = TK.ts; }
        var body = JSON.stringify(data);
        if (navigator.sendBeacon) { navigator.sendBeacon(BASE + '/api/track?key=' + encodeURIComponent(KEY), body); return; }
        fetch(BASE + '/api/track', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Chat-Key': KEY }, body: body, keepalive: true });
      } catch (e) {}
    });
  }
  function track(type, props) { props = props || {}; props.type = type; post(props); }
  function identify(email) {
    if (email && email.indexOf('@') > 0 && email !== EMAIL) { EMAIL = email; localStorage.setItem('derma_email', email); track('identify', {}); }
  }
  window.derma = function (cmd, a, b) { if (cmd === 'identify') identify(a); else if (cmd === 'track') track(a, b); };

  // ---- presence heartbeat (who's online / what page they're on) ----
  var USER = (window.__dermaCrmUser && typeof window.__dermaCrmUser === 'object') ? window.__dermaCrmUser : null;
  function heartbeat() {
    try {
      if (document.visibilityState === 'hidden') return;
      var pbody = JSON.stringify({ visitorId: VID, email: EMAIL, page: location.pathname, title: document.title, user: USER });
      var purl = BASE + '/api/track/presence?key=' + encodeURIComponent(KEY);
      if (navigator.sendBeacon) { navigator.sendBeacon(purl, pbody); }
      else { fetch(purl, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Chat-Key': KEY }, body: pbody, keepalive: true }); }
    } catch (e) {}
  }
  heartbeat();
  setInterval(heartbeat, 20000);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') heartbeat(); });

  // ---- product view: authoritative Woo data (plugin-injected) → JSON-LD → body-class ----
  function detectProduct() {
    var wp = window.__dermaCrmProduct;
    if (wp && wp.id) {
      track('product_view', { productId: parseInt(wp.id, 10) || undefined, name: wp.name, value: wp.price ? parseFloat(wp.price) : undefined, meta: wp.currency ? { currency: wp.currency } : undefined });
      return;
    }
    try {
      var blocks = document.querySelectorAll('script[type="application/ld+json"]');
      for (var i = 0; i < blocks.length; i++) {
        var j = JSON.parse(blocks[i].textContent || '{}');
        var arr = Array.isArray(j) ? j : (j['@graph'] || [j]);
        for (var k = 0; k < arr.length; k++) {
          var o = arr[k]; if (!o) continue;
          var ty = o['@type'];
          if (ty === 'Product' || (Array.isArray(ty) && ty.indexOf('Product') > -1)) {
            var off = o.offers ? (Array.isArray(o.offers) ? o.offers[0] : o.offers) : null;
            track('product_view', { name: o.name, value: off && off.price ? parseFloat(off.price) : undefined, productId: o.productID ? parseInt(o.productID, 10) : undefined });
            return;
          }
        }
      }
    } catch (e) {}
    // WooCommerce bonus: body class postid-N on a single-product page
    var cls = document.body ? document.body.className : '';
    if (cls.indexOf('single-product') > -1) {
      var m = cls.match(/postid-(\\d+)/); var t = document.querySelector('.product_title') || document.querySelector('h1');
      track('product_view', { productId: m ? parseInt(m[1], 10) : undefined, name: t ? t.textContent.trim() : document.title });
    }
  }

  // ---- conversion: authoritative Woo order (plugin-injected) → DOM/URL fallback ----
  function detectConversion() {
    var wo = window.__dermaCrmOrder;
    if (wo && wo.id) {
      track('checkout', { value: (wo.total != null) ? parseFloat(wo.total) : undefined, name: 'Order #' + wo.id, meta: { orderId: wo.id, currency: wo.currency, items: wo.items } });
      return;
    }
    var cls = document.body ? document.body.className : '';
    if (cls.indexOf('woocommerce-order-received') > -1 || /order-received|order-confirmation|thank[-_]?you|\\/success/i.test(location.href)) {
      var tot = document.querySelector('.order-total .amount, .woocommerce-order-overview__total .amount');
      track('checkout', { value: tot ? parseFloat(tot.textContent.replace(/[^0-9.]/g, '')) : undefined });
    } else if (cls.indexOf('woocommerce-checkout') > -1 || /\\/checkout/i.test(location.href)) {
      track('checkout_started', {});
    }
  }

  // ---- pageview (incl. SPA route changes) ----
  var lastUrl = null, scrollHit = {}, timeStart = Date.now(), timeSent = false;
  function pageview() {
    if (location.href === lastUrl) return; lastUrl = location.href;
    scrollHit = {}; timeStart = Date.now(); timeSent = false;
    track('pageview', { name: document.title });
    detectProduct(); detectConversion();
  }
  ['pushState', 'replaceState'].forEach(function (k) {
    var orig = history[k]; if (!orig) return;
    history[k] = function () { var r = orig.apply(this, arguments); setTimeout(pageview, 0); return r; };
  });
  window.addEventListener('popstate', function () { setTimeout(pageview, 0); });

  // ---- autocapture clicks on links & buttons ----
  document.addEventListener('click', function (ev) {
    var el = ev.target; if (!el || !el.closest) return;
    var t = el.closest('a, button, [role=button], input[type=submit], input[type=button]');
    if (!t) return;
    var text = (t.innerText || t.value || t.getAttribute('aria-label') || '').trim().slice(0, 120);
    var href = t.getAttribute ? t.getAttribute('href') : null;
    var meta = { tag: t.tagName.toLowerCase() };
    if (t.id) meta.id = t.id;
    if (href) meta.href = href;
    if (href && href.indexOf('http') === 0 && href.indexOf(location.host) === -1) meta.outbound = true;
    var lc = (((t.className || '') + ' ' + text) + '').toLowerCase();
    var type = (lc.indexOf('add to cart') > -1 || lc.indexOf('add-to-cart') > -1 || lc.indexOf('add_to_cart') > -1) ? 'add_to_cart' : 'click';
    track(type, { name: text || href || t.tagName, meta: meta });
  }, true);

  // ---- form submits + identify from email fields ----
  document.addEventListener('submit', function (ev) {
    var f = ev.target; if (!f || f.tagName !== 'FORM') return;
    try { var em = f.querySelector('input[type=email], input[name*=email i]'); if (em && em.value) identify(em.value); } catch (e) {}
    track('form_submit', { name: f.getAttribute('id') || f.getAttribute('name') || f.getAttribute('action') || 'form' });
  }, true);
  document.addEventListener('change', function (ev) {
    var el = ev.target; if (el && (el.type === 'email' || (el.name && /email/i.test(el.name))) && el.value) identify(el.value);
  }, true);

  // ---- scroll depth ----
  window.addEventListener('scroll', function () {
    var h = document.documentElement.scrollHeight - window.innerHeight; if (h <= 0) return;
    var pct = Math.round((window.scrollY / h) * 100);
    [25, 50, 75, 100].forEach(function (mark) { if (pct >= mark && !scrollHit[mark]) { scrollHit[mark] = 1; track('scroll_depth', { value: mark }); } });
  }, { passive: true });

  // ---- time on page ----
  function sendTime() { if (timeSent) return; timeSent = true; var sec = Math.round((Date.now() - timeStart) / 1000); if (sec > 1) track('page_time', { value: sec }); }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') sendTime(); });
  window.addEventListener('pagehide', sendTime);

  // ---- popups ----
  fetch(BASE + '/api/track/popups?key=' + encodeURIComponent(KEY)).then(function (r) { return r.json(); }).then(function (d) {
    var list = (d && d.popups) || []; if (!list.length) return;
    var shownKey = 'derma_popups_shown';
    var shown = JSON.parse(localStorage.getItem(shownKey) || '{}');
    var visits = parseInt(localStorage.getItem('derma_visits') || '0', 10) + 1;
    localStorage.setItem('derma_visits', String(visits));
    function el(tag, style) { var e = document.createElement(tag); if (style) e.setAttribute('style', style); return e; }
    // Only allow safe link schemes — reject javascript:/data: etc. on the CTA href.
    function safeUrl(u) { u = String(u || '#'); return /^(https?:|mailto:|tel:|#)/i.test(u) ? u : '#'; }
    function render(p) {
      if (shown[p.id]) return; shown[p.id] = 1; localStorage.setItem(shownKey, JSON.stringify(shown));
      var ov = el('div', 'position:fixed;inset:0;z-index:2147483600;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.4)');
      var box = el('div', 'background:#fff;max-width:420px;width:calc(100% - 32px);border-radius:14px;padding:24px;font-family:system-ui,sans-serif;box-shadow:0 10px 40px rgba(0,0,0,.3);position:relative');
      // Build with textContent, never innerHTML: title/body/ctaText/ctaUrl are
      // staff-authored and render on customers' public storefronts — concatenating
      // them into innerHTML was a stored XSS on a third-party site (audit #5).
      var closeBtn = el('button', 'position:absolute;top:10px;right:12px;border:none;background:none;font-size:20px;cursor:pointer;color:#888');
      closeBtn.setAttribute('aria-label', 'Close'); closeBtn.textContent = '×'; // × — no innerHTML anywhere
      box.appendChild(closeBtn);
      if (p.title) { var h = el('h3', 'margin:0 0 8px;font-size:20px;color:#0f172a'); h.textContent = p.title; box.appendChild(h); }
      if (p.body) { var bp = el('p', 'margin:0 0 16px;color:#475569;font-size:14px;line-height:1.5'); bp.textContent = p.body; box.appendChild(bp); }
      if (p.ctaText) {
        var a = el('a', 'display:inline-block;background:#2563eb;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-size:14px;font-weight:600');
        a.setAttribute('href', safeUrl(p.ctaUrl)); a.id = 'dp-cta'; a.textContent = p.ctaText;
        box.appendChild(a);
      }
      ov.appendChild(box); document.body.appendChild(ov);
      track('popup_shown', { name: String(p.id) });
      function close() { if (ov.parentNode) ov.parentNode.removeChild(ov); }
      closeBtn.onclick = close;
      ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
      var cta = box.querySelector('#dp-cta'); if (cta) cta.addEventListener('click', function () { track('popup_clicked', { name: String(p.id) }); });
    }
    list.forEach(function (p) {
      var v = p.triggerValue;
      if (p.trigger === 'time') setTimeout(function () { render(p); }, (v || 5) * 1000);
      else if (p.trigger === 'nth_visit') { if (visits >= (v || 2)) render(p); }
      else if (p.trigger === 'scroll') { var done = false; window.addEventListener('scroll', function () { if (done) return; var pct = (window.scrollY + window.innerHeight) / document.body.scrollHeight * 100; if (pct >= (v || 50)) { done = true; render(p); } }); }
      else if (p.trigger === 'exit_intent') { document.addEventListener('mouseout', function (e) { if (e.clientY <= 0) render(p); }); }
      else if (p.trigger === 'cart_value') { if (window.dermaCartTotal && window.dermaCartTotal >= (v || 0)) render(p); }
      else { render(p); }
    });
  }).catch(function () {});

  // init
  pageview();
})();`;

export async function GET(req: Request) {
  // Plugin gate: with tracking off, serve a no-op script — never break the
  // customer's site (the tag can stay embedded while the plugin is toggled).
  if (!(await isPluginEnabled("tracking"))) {
    return new Response("/* tracking disabled */", {
      headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": "public, max-age=300" },
    });
  }
  // Point every beacon + popup fetch at the brand/asset domain (Settings → Domain)
  // when set, so tracking, popups and identify calls stay on the white-label host
  // regardless of which origin served the snippet (gap #19). Falls back to the
  // request origin when no white-label domain is configured.
  const base = (await publicBaseUrl()) || new URL(req.url).origin;
  return new Response(SNIPPET.replace("__BASE__", base), {
    headers: {
      "content-type": "application/javascript; charset=utf-8",
      "cache-control": "public, max-age=300",
    },
  });
}
