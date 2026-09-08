import { NextRequest, NextResponse } from "next/server";
import { publicBaseUrl } from "@/lib/settings";
import { requireSiteKey } from "@/lib/connectors/site-key";
import { WORDPRESS_PLUGIN_VERSION } from "@/lib/connectors/wordpress-plugin";

export const dynamic = "force-dynamic";

/**
 * Update manifest for the installed WordPress plugin's self-updater. The plugin
 * polls this (publishable-key auth); when our version is newer than theirs,
 * WordPress offers a one-click update and pulls the fresh zip from the CRM.
 */
export async function GET(req: NextRequest) {
  const auth = await requireSiteKey(req);
  if (!auth.ok) return auth.response;

  const base = await publicBaseUrl();
  return NextResponse.json({
    version: WORDPRESS_PLUGIN_VERSION,
    slug: "derma-crm-connector",
    download_url: `${base}/api/connectors/wordpress/plugin?key=${encodeURIComponent(auth.key)}`,
  });
}
