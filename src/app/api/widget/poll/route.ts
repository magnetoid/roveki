import { pollMessages } from "@/lib/chat/chat";
import { corsJson, preflight, widgetAuthorized } from "@/lib/chat/widget";

export const dynamic = "force-dynamic";

export function OPTIONS() {
  return preflight();
}

export async function GET(req: Request) {
  const auth = await widgetAuthorized(req);
  if (!auth.configured) return corsJson({ error: "chat not configured" }, 503);
  if (!auth.ok) return corsJson({ error: "unauthorized" }, 403);

  const url = new URL(req.url);
  const token = url.searchParams.get("token") ?? "";
  const after = Number(url.searchParams.get("after") ?? 0) || 0;
  const r = await pollMessages(token, after);
  if (!r) return corsJson({ error: "unknown session" }, 404);
  return corsJson(r);
}
