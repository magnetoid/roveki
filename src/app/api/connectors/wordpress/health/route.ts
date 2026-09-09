import { NextRequest, NextResponse } from "next/server";
import { createHmac } from "node:crypto";
import { z } from "zod";
import { setWordpressStatus, provisionWordpressPushSecret, getWordpressPushSecret } from "@/lib/settings";
import { requireSiteKey } from "@/lib/connectors/site-key";
import { secretsMatch } from "@/lib/auth/auth";
import { rateLimit } from "@/lib/redis";
import { buildVersion } from "@/lib/changelog";

export const dynamic = "force-dynamic";

// All fields were already read as unknown — the route's own str()/=== guards do
// the coercion, so the schema only mirrors the old (fully lax) shape.
const healthSchema = z
  .object({
    site: z.unknown().optional(),
    wp_version: z.unknown().optional(),
    plugin_version: z.unknown().optional(),
    woo: z.unknown().optional(),
  })
  .passthrough();

/**
 * Health handshake for the installed WordPress plugin. The plugin POSTs here from
 * its settings page: we authenticate the publishable site key (same key the embed
 * scripts + ingest use, matched constant-time), record the site's last check-in +
 * metadata so the WordPress connector can show the link is alive, and return the
 * CRM's identity/version so the plugin can confirm it's talking to the right CRM.
 * Key-authenticated (not a logged-in session) — it's called from the WP server.
 *
 * The site key is PUBLISHABLE (the storefront embeds it), so this route treats its
 * caller as untrusted: it is rate-limited, and a check-in only counts as VERIFIED
 * — the state the store-write gate reads — when the body is HMAC-signed with the
 * paired secret. Unsigned pings still refresh the connector's liveness display but
 * can neither arm nor disarm the write channel.
 */
export async function POST(req: NextRequest) {
  const auth = await requireSiteKey(req);
  if (!auth.ok) return auth.response;

  // Read the raw body once — the signature is over exact bytes, so it must be
  // checked before parsing (same pattern as the signed ingest route).
  const raw = await req.text();
  let body: unknown;
  try {
    body = JSON.parse(raw || "{}");
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const parsed = healthSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  const b = parsed.data;
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : undefined);

  // Domain-separated signature (`roveki:health:v1:` + body), matching the write
  // channel's scheme so a signature minted for one purpose is never valid for
  // another — notably the PUBLIC hourly tracking token, which shares this secret.
  const secretNow = await getWordpressPushSecret();
  const expected = secretNow
    ? "sha256=" + createHmac("sha256", secretNow).update(`roveki:health:v1:${raw}`).digest("hex")
    : "";
  const verified = Boolean(secretNow && secretsMatch(req.headers.get("x-roveki-signature") ?? "", expected));

  // Rate-limit UNSIGNED callers only, and per IP. A single global bucket let one
  // site-key holder burn the whole allowance and 429 the paired plugin's own
  // check-ins — which stops `verifiedAt` advancing and disarms the write channel,
  // the exact outcome the signature check exists to prevent. A correctly-signed
  // body proves the paired store sent it, so it is never throttled here.
  if (!verified) {
    const ip = req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
    if (!(await rateLimit(`wp:health:${ip}`, 30, 60)).ok) {
      return NextResponse.json({ error: "rate_limited" }, { status: 429 });
    }
  }

  await setWordpressStatus(
    {
      lastSeenAt: new Date().toISOString(),
      siteUrl: str(b.site),
      wpVersion: str(b.wp_version),
      pluginVersion: str(b.plugin_version),
      wooActive: b.woo === true,
    },
    verified,
  );

  // Trust-on-first-use pairing: hand the plugin its HMAC signing secret exactly
  // once (on the first handshake after (re)pairing). It stores it in a WP option
  // that survives self-updates; we never return it again. Pre-pairing, the event
  // endpoint still accepts (bounded by rate-limit + authoritative pull).
  const { secret, fresh } = await provisionWordpressPushSecret({
    site: str(b.site),
    ip: req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? undefined,
  });

  return NextResponse.json({
    ok: true,
    product: "Roveki CRM",
    version: buildVersion(),
    ...(fresh ? { push_secret: secret } : {}),
  });
}
