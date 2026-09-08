import { NextResponse } from "next/server";
import { getPushConfig } from "@/lib/settings";
import { isPluginEnabled } from "@/lib/plugins";
import { getCurrentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

// Public — the website snippet fetches the applicationServerKey from here.
export async function GET() {
  // Staff (signed-in) always get the key — their own device notifications are
  // independent of the marketing Web Push plugin. For anonymous visitors,
  // plugin off → report unconfigured so the site snippet never prompts.
  const staff = await getCurrentUser().catch(() => null);
  if (!staff && !(await isPluginEnabled("webpush"))) {
    return NextResponse.json(
      { publicKey: null, configured: false },
      { headers: { "Access-Control-Allow-Origin": "*" } },
    );
  }
  const cfg = await getPushConfig();
  return NextResponse.json(
    { publicKey: cfg.publicKey, configured: cfg.configured },
    { headers: { "Access-Control-Allow-Origin": "*", "cache-control": "public, max-age=300" } },
  );
}
