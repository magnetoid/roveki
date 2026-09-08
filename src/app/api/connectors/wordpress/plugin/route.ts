import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { publicBaseUrl, chatWidgetKey, getCredentials, isWooConfigured } from "@/lib/settings";
import { secretsMatch } from "@/lib/auth/auth";
import { isPluginEnabled } from "@/lib/plugins";
import { buildWordpressPlugin, WORDPRESS_PLUGIN_VERSION } from "@/lib/connectors/wordpress-plugin";
import { handleApiError } from "@/lib/net/api-error";
import { rateLimit } from "@/lib/redis";

export const dynamic = "force-dynamic";

function clientIp(req: Request): string | null {
  return req.headers.get("x-real-ip")?.trim() || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
}

function hostOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

/** Generate + download the WordPress plugin, configured to this CRM. Admin-only. */
export async function GET(req: Request) {
  try {
    const key = await chatWidgetKey();
    // Two callers: an admin downloading from the connector modal (session auth),
    // or the site's own WP updater fetching an upgrade (publishable-key auth). The
    // zip contains only the already-public publishable key + app URL — no secrets.
    const providedKey = new URL(req.url).searchParams.get("key");
    const bySiteKey = Boolean(providedKey && key && secretsMatch(providedKey, key));
    if (!bySiteKey) {
      await requireRole(...ROLE_SETS.adminOnly);
    }

    // The site key is publishable (it ships in the storefront's HTML), and this
    // route reaches the zip builder without a session — so a key-authenticated
    // caller gets a bound on how often it can make us build one. A real update
    // fetches once; 20 per 10 minutes is far above that and far below abuse.
    // Session-authenticated admins skip it: they're already trusted, and an
    // admin clicking Download twice must never be told to wait.
    if (bySiteKey) {
      const ip = clientIp(req);
      if (ip) {
        const rl = await rateLimit(`wpplugin:ip:${ip}`, 20, 600);
        if (!rl.ok) {
          return Response.json({ error: "Too many requests. Please wait a few minutes." }, { status: 429 });
        }
      }
    }
    if (!key) {
      return Response.json(
        { error: "Set a publishable site key first — configure the Live chat connector, then download the plugin." },
        { status: 400 },
      );
    }
    const [tracking, push, creds, wooOn] = await Promise.all([
      isPluginEnabled("tracking"),
      isPluginEnabled("webpush"),
      getCredentials(),
      isWooConfigured(),
    ]);

    const { filename, body } = buildWordpressPlugin({
      appUrl: await publicBaseUrl(),
      siteKey: key,
      chat: true, // the site key implies chat is set up
      tracking,
      push,
      // Data-sync defaults on when the store's REST keys are set — the store
      // owner downloading the plugin wants data flowing; both stay toggleable.
      webhooks: wooOn,
      sync: wooOn,
      storeHost: hostOf(creds.wooStoreUrl),
      version: WORDPRESS_PLUGIN_VERSION,
    });

    return new Response(new Uint8Array(body), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Content-Length": String(body.length),
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return handleApiError(err, {
      tag: "[api/connectors/wordpress/plugin] failed:",
      message: "Could not generate the plugin.",
    });
  }
}
