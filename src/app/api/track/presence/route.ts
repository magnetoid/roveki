import { z } from "zod";
import { corsJson, preflight, widgetAuthorized } from "@/lib/chat/widget";
import { isPluginEnabled } from "@/lib/plugins";
import { recordPresence } from "@/lib/runtime/presence";
import { parseBody } from "@/lib/net/parse-body";

export const dynamic = "force-dynamic";

export function OPTIONS() {
  return preflight();
}

// Pure laxness mirror of the old cast (public, high-volume, spoofable) — every field is
// read through the `s(v: unknown)` coercer / optional chaining; only malformed JSON now
// 400s (re-wrapped through corsJson to keep the beacon's CORS).
const presenceSchema = z.custom<{
  visitorId?: string;
  email?: string;
  page?: string;
  title?: string;
  user?: { email?: string; name?: string; id?: string | number } | null;
}>();

/**
 * Presence heartbeat from the on-site tracking embed (~every 20s). Records who is
 * on the store right now and what page they're on, for the CRM's "Live" view.
 * Same publishable-key auth + CORS as /api/track; stores nothing durable — it's
 * short-TTL presence that expires on its own.
 */
export async function POST(req: Request) {
  // null = key-only auth: presence rides the tracking plugin (checked below), not livechat.
  const auth = await widgetAuthorized(req, null);
  if (!auth.configured) return corsJson({ error: "tracking not configured" }, 503);
  if (!auth.ok) return corsJson({ error: "unauthorized" }, 403);
  if (!(await isPluginEnabled("tracking"))) return corsJson({ ok: true, skipped: true });

  const parsed = await parseBody(req, presenceSchema);
  if (!parsed.ok) return corsJson({ error: "Invalid JSON body." }, 400);
  const b = parsed.data;
  const s = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : undefined);
  const email = (s(b.user?.email, 200) ?? s(b.email, 200))?.toLowerCase();
  const vid = s(b.visitorId, 80);
  const key = email ? `e:${email}` : vid ? `v:${vid}` : null;
  if (!key) return corsJson({ ok: true });

  await recordPresence({
    key,
    email,
    name: s(b.user?.name, 120),
    wpUserId: b.user?.id != null ? String(b.user.id).slice(0, 40) : undefined,
    page: s(b.page, 300),
    title: s(b.title, 200),
    anon: !email,
  });
  return corsJson({ ok: true });
}
