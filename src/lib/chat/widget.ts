/** Shared helpers for the PUBLIC live-chat widget endpoints (/api/widget/*).
 * These are reachable cross-origin from the website, gated by a publishable
 * site key — not the staff session. */
import { NextResponse } from "next/server";
import { chatWidgetKey } from "@/lib/settings";
import { isPluginEnabled } from "@/lib/plugins";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Chat-Key",
  "Access-Control-Max-Age": "86400",
};

export function corsJson(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, { status, headers: CORS });
}

export function preflight(): NextResponse {
  return new NextResponse(null, { status: 204, headers: CORS });
}

/** Authorize a widget request against the configured publishable key AND the
 * plugin switch that owns this surface — disabling the plugin turns the public
 * endpoints off (returns configured:false → 503), matching the widget being
 * hidden on the site.
 *
 * `plugin` defaults to "livechat" for the chat-widget routes. The tracking
 * routes (/api/track*) pass null: they share the same publishable site key but
 * are gated by the "tracking" plugin, which they check in-route so they can
 * answer plugin-off with a quiet 2xx. Coupling them to the livechat switch
 * meant turning Live chat off silently killed all site analytics too. */
export async function widgetAuthorized(
  req: Request,
  plugin: "livechat" | null = "livechat",
): Promise<{ ok: boolean; configured: boolean }> {
  const [key, enabled] = await Promise.all([
    chatWidgetKey(),
    plugin ? isPluginEnabled(plugin) : Promise.resolve(true),
  ]);
  if (!key || !enabled) return { ok: false, configured: false };
  const provided = req.headers.get("x-chat-key") ?? new URL(req.url).searchParams.get("key");
  return { ok: provided === key, configured: true };
}
