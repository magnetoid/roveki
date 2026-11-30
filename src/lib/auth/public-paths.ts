/**
 * The paths reachable without a signed session.
 *
 * Extracted from `proxy.ts` so the rule is a value a test can ITERATE rather
 * than a condition buried inside an edge function. That matters more here than
 * it looks: this list is a contract with callers we do not control — the
 * WordPress plugin, and WordPress core's own plugin updater — and a missing
 * entry does not fail here. It fails as a 401 on someone else's server, with no
 * error surfaced in this app at all.
 *
 * That is exactly how the plugin self-updater shipped broken for thirteen
 * releases: `/api/connectors/wordpress/plugin` was never listed, so the update
 * manifest advertised a download URL that always answered 401. The plugin's own
 * calls were all listed, because they appear as literal paths in the generated
 * PHP and were easy to eyeball. The download URL is not in that PHP — core
 * fetches it out of the manifest response — so nothing pointed at it.
 *
 * Anything added here must carry its own authentication INSIDE the handler
 * (site key, HMAC signature, bearer token, or a signed one-time token). This
 * list only says "the session gate does not apply"; it never means "unauthed".
 *
 * Edge-safe by construction: pure string logic, zero imports.
 */

/**
 * Exact path or a child segment of it — so an allow-listed prefix like
 * `/api/cron` doesn't also admit a future `/api/cron-admin` route with no
 * session (a latent footgun with a bare `startsWith`).
 */
export function underPath(pathname: string, base: string): boolean {
  return pathname === base || pathname.startsWith(base + "/");
}

/** True when the session gate must not apply to `pathname`. */
export function isPublicPath(pathname: string): boolean {
  return (
    pathname === "/login" ||
    pathname === "/reset-password" || // public set-new-password page (emailed token gates it)
    pathname.startsWith("/api/auth/") ||
    underPath(pathname, "/api/cron") ||
    underPath(pathname, "/api/widget") || // public live-chat widget (gated by its own site key)
    underPath(pathname, "/api/track") || // website tracking + popups (gated by the site key)
    underPath(pathname, "/api/ingest") || // store → CRM sync trigger from the WP plugin (gated by the site key)
    underPath(pathname, "/api/connectors/wordpress/health") || // WP plugin → CRM presence handshake (site-key gated)
    underPath(pathname, "/api/connectors/wordpress/update") || // WP plugin → CRM self-update poll (site-key gated)
    underPath(pathname, "/api/connectors/wordpress/write-status") || // WP plugin → CRM store-write kill-switch (site-key gated)
    // WordPress CORE (not the plugin) fetches this when an admin clicks "Update
    // now" — it is the `download_url` the update manifest above hands out, and
    // core sends no session cookie. Site-key gated inside, and the zip carries
    // only the already-publishable key + app URL. Rate-limited, because unlike
    // its siblings this one builds an archive on every call.
    underPath(pathname, "/api/connectors/wordpress/plugin") ||
    underPath(pathname, "/api/webhooks") || // inbound SMS/WhatsApp/Telegram (gated by inboundWebhookSecret)
    pathname === "/api/stripe/webhook" || // Stripe events (gated by the webhook signing secret)
    pathname === "/api/superpayments/webhook" || // Super Payments events (gated by the webhook signing secret)
    underPath(pathname, "/api/mcp") || // CRM MCP server (gated by its own bearer token)
    underPath(pathname, "/api/janus/mcp") || // Janus's own MCP door (gated by Janus's key; the rest of /api/janus needs a session)
    pathname === "/api/push/subscribe" || // public Web Push opt-in from the website snippet
    pathname === "/api/push/unsubscribe" ||
    pathname === "/api/push/vapid" || // public VAPID key for the snippet
    pathname === "/api/push/sw.js" || // service-worker source (public)
    pathname === "/api/push/embed" || // public Web Push opt-in snippet
    pathname === "/manifest.webmanifest" || // PWA manifest (fetched without cookies)
    pathname === "/sw.js" || // the CRM's own service worker (PWA + staff push)
    pathname === "/offline" || // static offline fallback, pre-cached by the SW
    pathname.startsWith("/api/public/") || // email open/click/unsubscribe + landing-form endpoints
    underPath(pathname, "/unsubscribe") || // public unsubscribe confirm page (HMAC-token gated)
    pathname.startsWith("/p/") // published landing pages (public by design)
  );
}
