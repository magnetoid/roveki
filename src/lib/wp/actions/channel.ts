/**
 * WP action channel — the app → store command path (ADR 0026).
 *
 * This is the ONE place the app is allowed to *mutate* the connected store, and
 * it deliberately lives OUTSIDE `src/lib/woo/` (whose ADR-0007 torsor guard
 * forbids write HTTP methods): store writes never go through the read-only Woo
 * REST client. Instead the app POSTs a signed command to the plugin's own REST
 * route, and the plugin performs the mutation natively inside WordPress.
 *
 * Inverse of the ingest path: here the APP is the signer. The body is HMAC-signed
 * over its exact raw bytes with the paired push secret; the plugin verifies
 * fail-closed. We NEVER send an unsigned write — with no paired secret the action
 * is unavailable. A write also requires the admin master-switch (`isWpWriteEnabled`,
 * default off) and a fresh check-in from a Woo-active plugin at/above the feature's
 * minimum version.
 */
import { createHmac } from "node:crypto";
import {
  getWordpressVerified,
  getWordpressPushSecret,
  isWpWriteEnabled,
  chatWidgetKey,
  getCredentials,
} from "@/lib/settings";
import { rateLimit } from "@/lib/redis";
import { semverGte } from "@/lib/wp/semver";

/** A store write couldn't be attempted (not a store error — the channel itself is
 * unusable). Carries a machine `reason` slug and a human-readable message so the
 * feature can hide gracefully (graceful-off) instead of breaking. */
export class WpActionUnavailable extends Error {
  reason: string;
  constructor(reason: string, message?: string) {
    super(message ?? reason);
    this.name = "WpActionUnavailable";
    this.reason = reason;
  }
}

/**
 * How recently the plugin must have proved it's alive for a write to be attempted.
 * The plugin re-checks in on a 15-minute WP-cron; WP-cron is traffic-triggered and
 * imprecise, so the window allows a couple of missed ticks — it exists to stop us
 * commanding a store that's gone, not to measure minutes.
 */
const FRESH_MS = 45 * 60_000;

export interface WpTransportCheck {
  available: boolean;
  /** Machine slug when unavailable (write_disabled | unpaired | no_store_url |
   * unverified | woo_inactive | stale | outdated), else null. */
  reason: string | null;
  /** Human-readable explanation when unavailable, else null. */
  detail: string | null;
  /** The TRUSTED write target: the admin-configured store URL, never the value the
   * plugin reported over the public-key health channel. */
  siteUrl: string | null;
  pluginVersion: string | null;
}

/**
 * Can we issue a signed write command to the plugin right now? Requires, in order:
 * the write master-switch ON, a paired secret, an admin-configured store URL, and
 * a fresh VERIFIED check-in (HMAC-signed with the paired secret) from a Woo-active
 * plugin at/above `minPluginVersion`.
 *
 * Two deliberate trust rules, both because the health handshake is authenticated
 * only by the PUBLISHABLE site key that the storefront embeds in its HTML:
 *  1. The write target is the admin-configured `wooStoreUrl` — the same value the
 *     read client trusts — never `status.siteUrl`. Otherwise anyone who copied the
 *     site key could repoint our signed commands at a server they control, capture
 *     a valid signed create-order (customer PII included) and answer with a
 *     phishing pay-link that staff would forward to the customer.
 *  2. Readiness is read from the `verified*` fields, which only a signed check-in
 *     can write. Otherwise the same key holder could fake freshness, or flip
 *     `wooActive` false and switch the feature off for everyone.
 */
export async function checkWpTransport(
  minPluginVersion: string,
  opts: { mutates?: boolean } = {},
): Promise<WpTransportCheck> {
  const mutates = opts.mutates !== false;
  const verified = await getWordpressVerified();
  const storeUrl = (await getCredentials()).wooStoreUrl ?? null;
  const base = { siteUrl: storeUrl, pluginVersion: verified.pluginVersion };
  const off = (reason: string, detail: string): WpTransportCheck => ({ available: false, reason, detail, ...base });

  // The write master-switch gates MUTATIONS only. A read-only command (pricing)
  // must not be dead just because writes are off — that switch exists to stop the
  // app changing the store, and asking the store what something costs changes
  // nothing. Everything below still applies: no unsigned command ever goes out,
  // and the plugin must be paired, fresh and new enough.
  if (mutates && !(await isWpWriteEnabled())) {
    return off("write_disabled", "Store writes are turned off. An admin can enable them in Super Admin → Connectors.");
  }
  if (!(await getWordpressPushSecret())) {
    return off("unpaired", "The WordPress plugin isn't paired yet — open its Settings → Derma CRM page once to pair.");
  }
  if (!storeUrl) {
    return off("no_store_url", "No store URL is configured — set the WooCommerce store URL in Settings → Connectors.");
  }
  if (!verified.at) {
    return off(
      "unverified",
      `The plugin hasn't proved its identity yet — update it to v${minPluginVersion} or newer, which signs its check-in.`,
    );
  }
  if (verified.wooActive === false) {
    return off("woo_inactive", "WooCommerce isn't active on the connected site.");
  }
  const ageMs = Date.now() - new Date(verified.at).getTime();
  if (!(ageMs < FRESH_MS)) {
    return off("stale", "The plugin hasn't checked in recently — it may be offline.");
  }
  if (!semverGte(verified.pluginVersion, minPluginVersion)) {
    return off("outdated", `The store plugin must be updated to v${minPluginVersion} or newer to create orders.`);
  }
  return { available: true, reason: null, detail: null, ...base };
}

export interface WpActionResult {
  ok: boolean;
  status: number;
  data: unknown;
  /** The URL the command was actually sent to, so callers can check that anything
   * the store hands back (notably a pay-link) belongs to that same origin. */
  targetUrl: string;
}

export interface WpActionOptions {
  /** Minimum plugin version that implements this action's route. */
  minPluginVersion: string;
  /** Rate-limit bucket + [limit, windowSeconds]; defaults to a modest per-action cap. */
  rateKey?: string;
  rate?: [number, number];
  /** Does this command CHANGE the store? Default true. Set false for a read-only
   * command (pricing), which must work with the write master-switch off. */
  mutates?: boolean;
}

/**
 * Send a signed write command to the plugin. Throws `WpActionUnavailable` when the
 * transport isn't usable (never falls back to unsigned — this is a write). Signs
 * the exact raw JSON body with the paired secret and POSTs to
 * `${siteUrl}/wp-json/derma-crm/v1/${path}`. Returns the parsed response; callers
 * are responsible for auditing the mutation.
 */
export async function wpAction(
  action: string,
  path: string,
  payload: unknown,
  opts: WpActionOptions,
): Promise<WpActionResult> {
  const check = await checkWpTransport(opts.minPluginVersion, { mutates: opts.mutates });
  if (!check.available || !check.siteUrl) {
    throw new WpActionUnavailable(check.reason ?? "unavailable", check.detail ?? "Store writes aren't available.");
  }
  const secret = await getWordpressPushSecret();
  if (!secret) throw new WpActionUnavailable("unpaired", "The WordPress plugin isn't paired.");

  const [limit, windowS] = opts.rate ?? [30, 60];
  const rl = await rateLimit(opts.rateKey ?? `wp:action:${action}`, limit, windowS);
  if (!rl.ok) throw new WpActionUnavailable("rate_limited", "Too many store commands just now — try again shortly.");

  // Stamp the command with a send time (unix seconds) INSIDE the signed body, so
  // the plugin can reject a stale/replayed command (a captured signed request is
  // only valid for a few minutes). Objects only — non-object payloads sign as-is.
  const stamped =
    payload && typeof payload === "object" && !Array.isArray(payload)
      ? { ...(payload as Record<string, unknown>), _ts: Math.floor(Date.now() / 1000) }
      : payload;
  const raw = JSON.stringify(stamped ?? {});
  // Domain-separated signature: sign a purpose-tagged message, never the bare
  // body. The plugin serves a PUBLIC hourly tracking token HMAC'd with the same
  // secret; without this tag that public token would be a valid signature for a
  // crafted body, letting an unauthenticated caller satisfy the write gate. The
  // plugin verifier recomputes over the identical `derma:<action>:v1:` + body.
  const signedMessage = `derma:${action}:v1:${raw}`;
  const sig = "sha256=" + createHmac("sha256", secret).update(signedMessage).digest("hex");
  const key = await chatWidgetKey();
  const url = `${check.siteUrl.replace(/\/+$/, "")}/wp-json/derma-crm/v1/${path}`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-Derma-Signature": sig,
      ...(key ? { "X-Derma-Key": key } : {}),
    },
    body: raw,
    signal: AbortSignal.timeout(15_000),
  });

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { ok: res.ok, status: res.status, data, targetUrl: url };
}
