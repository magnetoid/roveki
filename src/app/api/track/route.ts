import { z } from "zod";
import { storeEvent } from "@/lib/crm/tracking";
import { verifyTrackToken } from "@/lib/crm/track-signature";
import { corsJson, preflight, widgetAuthorized } from "@/lib/chat/widget";
import { isPluginEnabled } from "@/lib/plugins";
import { getTrackRequireSignature } from "@/lib/settings";
import { log } from "@/lib/observability/logger";
import { rateLimit } from "@/lib/redis";
import { parseBody } from "@/lib/net/parse-body";

export const dynamic = "force-dynamic";

const clientIp = (req: Request): string | null =>
  req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;

/** Hard ceiling on the free-form `meta` blob. Every other field is length-capped in
 * storeEvent; meta is jsonb and was the one unbounded field on an anonymous route. */
const MAX_META_BYTES = 4_000;

function cappedMeta(meta: unknown): unknown {
  if (meta == null) return null;
  try {
    return JSON.stringify(meta).length > MAX_META_BYTES ? null : meta;
  } catch {
    return null; // circular/unserialisable → drop rather than fail the beacon
  }
}

export function OPTIONS() {
  return preflight();
}

interface RawEvent {
  visitorId?: string;
  email?: string;
  type?: string;
  url?: string;
  productId?: number;
  value?: number;
  name?: string;
  referrer?: string;
  meta?: unknown;
}

// Pure laxness mirror of the old whole-body cast (public, high-volume, spoofable) —
// the route reads `b.events` / treats `b` itself as an event and validates per-event;
// only malformed JSON now 400s (re-wrapped through corsJson to keep the beacon's CORS).
const eventSchema = z.custom<RawEvent & { events?: RawEvent[]; tt?: number; ts?: string }>();

export async function POST(req: Request) {
  // null = key-only auth: tracking is gated by its OWN plugin below, not livechat.
  const auth = await widgetAuthorized(req, null);
  if (!auth.configured) return corsJson({ error: "tracking not configured" }, 503);
  if (!auth.ok) return corsJson({ error: "unauthorized" }, 403);
  // Plugin off → accept quietly (2xx) so the site snippet doesn't error, store nothing.
  if (!(await isPluginEnabled("tracking"))) return corsJson({ ok: true, skipped: "tracking plugin disabled" });

  // The site key is PUBLISHABLE (the embed ships it in a data-key attribute), so it
  // identifies the site — it does not authenticate the sender. Without a limiter
  // anyone who views source can flood events, attribute them to any customer's
  // timeline by `email`, and poison segments/automations that trigger on them. The
  // sibling widget routes on this same key already limit; this one was the omission.
  // Generous: a real page can legitimately batch a burst of events.
  const ip = clientIp(req);
  if (ip && !(await rateLimit(`track:${ip}`, 120, 60)).ok) {
    return corsJson({ error: "Too many events — slow down." }, 429);
  }

  const parsed = await parseBody(req, eventSchema);
  if (!parsed.ok) return corsJson({ error: "Invalid JSON body." }, 400);
  const b = parsed.data;

  // Signed-token check (P1: the site key is publishable, so it identifies but
  // never authenticates). The plugin injects an hourly HMAC token the embed
  // echoes as tt/ts. Enforcement is opt-in (Settings → Tracking & popups) so
  // stores on an older plugin — or non-WordPress sites, which have no secret to
  // sign with ("unpaired") — keep tracking until the admin flips it on.
  if (await getTrackRequireSignature()) {
    const verdict = await verifyTrackToken(b.tt, b.ts);
    if (verdict === "invalid") {
      // Observable refusal: the sender never sees beacon errors, so a stale
      // cache / broken plugin silently thinning tracking must at least be
      // visible in the server logs (searchable via tag=track).
      log.warn("track", "signed-token refused", { hasToken: typeof b.ts === "string", ip: ip ?? undefined });
      return corsJson({ error: "invalid tracking signature" }, 403);
    }
  }

  const list = Array.isArray(b.events) ? b.events : [b];
  for (const e of list.slice(0, 20)) {
    if (!e || typeof e.type !== "string") continue;
    await storeEvent({
      visitorId: e.visitorId ?? b.visitorId,
      email: e.email ?? b.email,
      type: e.type,
      url: e.url,
      productId: typeof e.productId === "number" ? e.productId : undefined,
      value: typeof e.value === "number" ? e.value : undefined,
      name: e.name,
      referrer: e.referrer,
      meta: cappedMeta(e.meta),
    });
  }
  return corsJson({ ok: true });
}
