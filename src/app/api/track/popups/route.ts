import { listActivePopups } from "@/lib/crm/tracking";
import { corsJson, preflight, widgetAuthorized } from "@/lib/chat/widget";
import { isPluginEnabled } from "@/lib/plugins";

export const dynamic = "force-dynamic";

export function OPTIONS() {
  return preflight();
}

export async function GET(req: Request) {
  // null = key-only auth: popups ride the tracking plugin (checked below), not livechat.
  const auth = await widgetAuthorized(req, null);
  if (!auth.ok) return corsJson({ popups: [] }); // fail soft
  if (!(await isPluginEnabled("tracking"))) return corsJson({ popups: [] });
  return corsJson({ popups: await listActivePopups() });
}
