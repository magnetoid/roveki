// Serves the embeddable live-chat widget script. The website includes:
//   <script src="https://<app>/api/widget/embed" data-key="<chatWidgetKey>"></script>
// Appearance/behaviour (accent, greeting, launcher, require-email, mobile) come
// from Settings → Chat and are baked in at serve time. When the Live chat plugin
// is off or no site key is set, a harmless no-op script is returned so the widget
// simply disappears from the website with no errors.
import { getChatConfig, publicBaseUrl } from "@/lib/settings";
import { isPluginEnabled } from "@/lib/plugins";

export const dynamic = "force-dynamic";

// Placeholders are substituted at serve time: __BASE__ (origin), __ACCENT__ (hex,
// server-validated), __EXTRA_CSS__, __GREETING__/__LAUNCHER__ (JSON string
// literals — safe in JS, applied via textContent so no HTML injection),
// __REQUIRE_EMAIL__ (bool literal).
const WIDGET_JS = `(function () {
  const s = document.currentScript;
  const KEY = (s && s.getAttribute('data-key')) || '';
  const BASE = __BASE__;
  const GREETING = __GREETING__;
  const LAUNCHER = __LAUNCHER__;
  const REQUIRE_EMAIL = __REQUIRE_EMAIL__;
  if (!KEY) { console.warn('[roveki-chat] missing data-key on the script tag'); return; }
  let TOKEN = localStorage.getItem('roveki_chat_token') || '';
  let lastId = 0;
  let isOpen = false;

  const css = document.createElement('style');
  css.textContent = '#dc-btn{position:fixed;bottom:20px;right:20px;width:56px;height:56px;border-radius:50%;background:__ACCENT__;color:#fff;border:none;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.25);font-size:24px;z-index:2147483000}'
    + '#dc-cta{position:fixed;bottom:84px;right:20px;max-width:200px;background:#fff;color:#0f172a;border:1px solid #e2e8f0;border-radius:16px;padding:6px 12px;font-size:13px;box-shadow:0 4px 14px rgba(0,0,0,.15);cursor:pointer;z-index:2147483000;font-family:system-ui,-apple-system,sans-serif}'
    + '#dc-panel{position:fixed;bottom:88px;right:20px;width:340px;max-width:calc(100vw - 40px);height:460px;max-height:calc(100vh - 120px);background:#fff;border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.25);display:none;flex-direction:column;overflow:hidden;z-index:2147483000;font-family:system-ui,-apple-system,sans-serif}'
    + '#dc-head{background:__ACCENT__;color:#fff;padding:12px 14px;font-weight:600}'
    + '#dc-msgs{flex:1;overflow-y:auto;padding:12px;background:#f8fafc;display:flex;flex-direction:column}'
    + '.dc-m{margin:4px 0;max-width:82%;padding:8px 10px;border-radius:10px;font-size:14px;line-height:1.35;word-wrap:break-word;white-space:pre-wrap}'
    + '.dc-in{background:#fff;border:1px solid #e2e8f0;color:#0f172a;align-self:flex-start}'
    + '.dc-out{background:__ACCENT__;color:#fff;align-self:flex-end}'
    + '#dc-foot{display:flex;gap:6px;padding:10px;border-top:1px solid #e2e8f0}'
    + '#dc-input{flex:1;border:1px solid #cbd5e1;border-radius:8px;padding:8px;font-size:14px;outline:none}'
    + '#dc-send{background:__ACCENT__;color:#fff;border:none;border-radius:8px;padding:8px 12px;cursor:pointer}'
    + '#dc-pre{padding:12px;display:flex;flex-direction:column;gap:6px}'
    + '#dc-pre input{border:1px solid #cbd5e1;border-radius:8px;padding:8px;font-size:14px}'
    + '#dc-pre .dc-hint{font-size:12px;color:#dc2626;margin:0}'
    + '#dc-start{background:__ACCENT__;color:#fff;border:none;border-radius:8px;padding:8px;cursor:pointer}'
    + '__EXTRA_CSS__';
  document.head.appendChild(css);

  const btn = document.createElement('button'); btn.id = 'dc-btn'; btn.textContent = '\\uD83D\\uDCAC';
  document.body.appendChild(btn);
  const panel = document.createElement('div'); panel.id = 'dc-panel';
  // Static structure only — every dynamic/visitor value (greeting, launcher,
  // messages) is set via textContent below, so there's no injection surface here.
  panel.innerHTML = '<div id="dc-head"></div><div id="dc-msgs"></div>'
    + '<div id="dc-pre"><input id="dc-name" placeholder="Your name (optional)"><input id="dc-email" type="email" placeholder="Your email' + (REQUIRE_EMAIL ? '' : ' (optional)') + '"><p class="dc-hint" style="display:none"></p><button id="dc-start">Start chat</button></div>'
    + '<div id="dc-foot" style="display:none"><input id="dc-input" placeholder="Type a message..."><button id="dc-send">Send</button></div>';
  document.body.appendChild(panel);

  panel.querySelector('#dc-head').textContent = GREETING;
  let cta = null;
  if (LAUNCHER) {
    cta = document.createElement('div'); cta.id = 'dc-cta'; cta.textContent = LAUNCHER;
    document.body.appendChild(cta);
  }

  const msgs = panel.querySelector('#dc-msgs');
  const pre = panel.querySelector('#dc-pre');
  const foot = panel.querySelector('#dc-foot');
  const input = panel.querySelector('#dc-input');
  const hint = panel.querySelector('.dc-hint');

  function api(path, opts) {
    opts = opts || {}; opts.headers = opts.headers || {};
    opts.headers['X-Chat-Key'] = KEY;
    if (opts.body) opts.headers['Content-Type'] = 'application/json';
    return fetch(BASE + path, opts).then(function (r) { return r.json().catch(function () { return {}; }); });
  }
  function render(m) {
    const d = document.createElement('div');
    d.className = 'dc-m ' + (m.direction === 'out' ? 'dc-out' : 'dc-in');
    d.textContent = m.body;
    msgs.appendChild(d); msgs.scrollTop = msgs.scrollHeight;
    if (m.id > lastId) lastId = m.id;
  }
  function poll() {
    if (!TOKEN) return;
    api('/api/widget/poll?token=' + encodeURIComponent(TOKEN) + '&after=' + lastId).then(function (r) {
      if (r && r.messages) r.messages.forEach(render);
    });
  }
  function showChat() { pre.style.display = 'none'; foot.style.display = 'flex'; }

  if (TOKEN) showChat();

  panel.querySelector('#dc-start').onclick = function () {
    const name = panel.querySelector('#dc-name').value;
    const email = panel.querySelector('#dc-email').value;
    if (REQUIRE_EMAIL && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test((email || '').trim())) {
      hint.textContent = 'Please enter a valid email to start.'; hint.style.display = 'block'; return;
    }
    hint.style.display = 'none';
    api('/api/widget/session', { method: 'POST', body: JSON.stringify({ name: name, email: email, pageUrl: location.href }) }).then(function (r) {
      if (r && r.token) { TOKEN = r.token; localStorage.setItem('roveki_chat_token', TOKEN); showChat(); poll(); }
    });
  };
  function send() {
    const v = input.value.trim(); if (!v || !TOKEN) return;
    input.value = '';
    api('/api/widget/message', { method: 'POST', body: JSON.stringify({ token: TOKEN, body: v }) }).then(poll);
  }
  panel.querySelector('#dc-send').onclick = send;
  input.addEventListener('keydown', function (e) { if (e.key === 'Enter') send(); });
  function toggleOpen() {
    isOpen = !isOpen;
    panel.style.display = isOpen ? 'flex' : 'none';
    if (cta) cta.style.display = isOpen ? 'none' : 'block';
    if (isOpen) poll();
  }
  btn.onclick = toggleOpen;
  if (cta) cta.onclick = toggleOpen;
  setInterval(function () { if (isOpen) poll(); }, 4000);
})();`;

const NOOP_JS = `/* roveki live chat is turned off */`;

export async function GET(req: Request) {
  // Widget API calls (/api/widget/*) go to the brand domain when set (Settings →
  // Domain), else the request origin (gap #19).
  const base = (await publicBaseUrl()) || new URL(req.url).origin;
  const [cfg, enabled] = await Promise.all([getChatConfig(), isPluginEnabled("livechat")]);

  // Function-form replacements so `$` sequences in the values (e.g. `$&`, `$'`) are
  // NOT treated as replaceAll special patterns. Values that land in a JS string
  // literal (BASE, GREETING, LAUNCHER) are JSON.stringify'd; the accent is a
  // server-validated #rrggbb hex; EXTRA_CSS/REQUIRE_EMAIL are server-controlled.
  const extraCss = cfg.showOnMobile
    ? ""
    : "@media (max-width:639px){#dc-btn,#dc-cta,#dc-panel{display:none!important}}";
  const body =
    enabled && cfg.configured
      ? WIDGET_JS.replaceAll("__BASE__", () => JSON.stringify(base))
          .replaceAll("__ACCENT__", () => cfg.accentColor)
          .replaceAll("__EXTRA_CSS__", () => extraCss)
          .replaceAll("__GREETING__", () => JSON.stringify(cfg.greeting))
          .replaceAll("__LAUNCHER__", () => JSON.stringify(cfg.launcherText))
          .replaceAll("__REQUIRE_EMAIL__", () => (cfg.requireEmail ? "true" : "false"))
      : NOOP_JS;

  return new Response(body, {
    headers: {
      "content-type": "application/javascript; charset=utf-8",
      // Short cache so toggling the plugin / changing options propagates quickly.
      "cache-control": "public, max-age=60",
    },
  });
}
