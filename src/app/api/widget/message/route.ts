import { z } from "zod";
import { addWidgetMessage } from "@/lib/chat/chat";
import { corsJson, preflight, widgetAuthorized } from "@/lib/chat/widget";
import { rateLimit } from "@/lib/redis";
import { parseBody } from "@/lib/net/parse-body";

export const dynamic = "force-dynamic";

const clientIp = (req: Request): string | null =>
  req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;

export function OPTIONS() {
  return preflight();
}

// Pure laxness mirror of the old cast (public) — the route String-coerces both fields
// and addWidgetMessage validates; only malformed JSON now 400s (via corsJson for CORS).
const messageSchema = z.custom<{ token?: string; body?: string }>();

export async function POST(req: Request) {
  const auth = await widgetAuthorized(req);
  if (!auth.configured) return corsJson({ error: "chat not configured" }, 503);
  if (!auth.ok) return corsJson({ error: "unauthorized" }, 403);

  // Public endpoint (publishable key) — cap message rate per IP so it can't be
  // scripted to flood the staff inbox. Fails open when Redis isn't configured.
  const ip = clientIp(req);
  if (ip && !(await rateLimit(`widget:msg:${ip}`, 60, 60)).ok) {
    return corsJson({ error: "You're sending messages too quickly — please slow down." }, 429);
  }

  const parsed = await parseBody(req, messageSchema);
  if (!parsed.ok) return corsJson({ error: "Invalid JSON body." }, 400);
  const b = parsed.data;
  const r = await addWidgetMessage(String(b.token ?? ""), String(b.body ?? ""));
  if (!r.ok) return corsJson({ error: r.error ?? "failed" }, 400);
  return corsJson({ ok: true });
}
