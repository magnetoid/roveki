import { createHmac, timingSafeEqual } from "node:crypto";
import { getWordpressPushSecret } from "@/lib/settings";

/**
 * Signed website-tracking tokens (P1 backlog: /api/track was gated only by the
 * PUBLISHABLE site key, so anyone who viewed source could flood events and
 * poison customer timelines/segments).
 *
 * A browser can't hold a secret, so the WordPress plugin — which holds the
 * paired push secret server-side — injects an hourly-rotating page token
 *   window.__dermaCrmTrack = { tt: <hour-bucket>, ts: HMAC(secret, "track:"+tt) }
 * and serves it from an uncacheable admin-ajax endpoint the embed uses to
 * refresh a stale copy (full-page caches freeze the inline one). The embed
 * echoes it on every event; this module verifies it.
 *
 * HONEST THREAT MODEL (adversarial review 2026-07-25): this is an hourly
 * shared token, not a per-visitor/per-event signature. It stops OFFLINE key
 * abuse — a site key harvested from configs, exports or old page copies can no
 * longer inject events — and forces a live attacker to re-scrape the victim
 * store every hour (detectable, rate-limited). It does NOT stop an attacker
 * who actively fetches the store's public pages each hour. Revenue is immune
 * either way: commerce figures come from synced woo_orders, never client
 * events; the exposure is timeline/segment pollution.
 *
 * Verification accepts the current bucket ±1 (store↔CRM clock skew, and events
 * fired just after a rotation from a page loaded just before it).
 */

export const TRACK_BUCKET_MS = 3_600_000; // 1 hour

export function trackBucket(now = Date.now()): number {
  return Math.floor(now / TRACK_BUCKET_MS);
}

export function signTrackBucket(secret: string, bucket: number): string {
  return createHmac("sha256", secret).update(`track:${bucket}`).digest("hex");
}

function safeEq(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export type TrackVerdict = "valid" | "invalid" | "unpaired";

/** Verify a token pair off an incoming event body. `unpaired` = no push secret
 * provisioned yet (pre-pairing / non-WordPress site) — the caller decides what
 * that means (today: accept, since there is nothing to sign with). */
export async function verifyTrackToken(tt: unknown, ts: unknown): Promise<TrackVerdict> {
  const secret = await getWordpressPushSecret();
  if (!secret) return "unpaired";
  if (typeof ts !== "string" || ts.length === 0) return "invalid";
  const bucket = typeof tt === "number" && Number.isFinite(tt) ? Math.floor(tt) : NaN;
  const cur = trackBucket();
  if (bucket !== cur && bucket !== cur - 1 && bucket !== cur + 1) return "invalid";
  return safeEq(ts, signTrackBucket(secret, bucket)) ? "valid" : "invalid";
}
