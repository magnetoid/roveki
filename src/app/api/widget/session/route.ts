import { z } from "zod";
import { createSession } from "@/lib/chat/chat";
import { corsJson, preflight, widgetAuthorized } from "@/lib/chat/widget";
import { getChatConfig } from "@/lib/settings";
import { rateLimit } from "@/lib/redis";
import { parseBody } from "@/lib/net/parse-body";

export const dynamic = "force-dynamic";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clientIp = (req: Request): string | null =>
  req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;

export function OPTIONS() {
  return preflight();
}

// Pure laxness mirror of the old cast (public) — fields are passed straight to
// createSession (which trims/normalizes); only malformed JSON now 400s (via corsJson).
const sessionSchema = z.custom<{ name?: string; email?: string; pageUrl?: string }>();

export async function POST(req: Request) {
  const auth = await widgetAuthorized(req);
  if (!auth.configured) return corsJson({ error: "chat not configured" }, 503);
  if (!auth.ok) return corsJson({ error: "unauthorized" }, 403);

  // Public endpoint (publishable key) — cap session creation per IP so it can't
  // be scripted to flood the staff inbox. Fails open when Redis isn't configured.
  const ip = clientIp(req);
  if (ip && !(await rateLimit(`widget:session:${ip}`, 15, 600)).ok) {
    return corsJson({ error: "Too many chats started — please try again shortly." }, 429);
  }

  const parsed = await parseBody(req, sessionSchema);
  if (!parsed.ok) return corsJson({ error: "Invalid JSON body." }, 400);
  const b = parsed.data;
  // Enforce the "require an email" option server-side — the widget script also
  // checks it, but a direct API call would otherwise bypass it.
  const cfg = await getChatConfig();
  if (cfg.requireEmail && !EMAIL_RE.test((b.email ?? "").trim())) {
    return corsJson({ error: "A valid email is required to start a chat." }, 400);
  }
  const { token, sessionId } = await createSession({ name: b.name, email: b.email, pageUrl: b.pageUrl });
  return corsJson({ token, sessionId });
}
