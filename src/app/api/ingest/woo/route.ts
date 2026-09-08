import { NextRequest, NextResponse } from "next/server";
import { runSync, isSyncRunning } from "@/lib/woo/sync";
import { recomputeAndMaterialize } from "@/lib/pipeline";
import { markRecomputeNeeded, markRecomputeSucceeded } from "@/lib/analytics/recompute-queue";
import { isWooConfigured } from "@/lib/settings";
import { requireSiteKey } from "@/lib/connectors/site-key";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Store → CRM ingest trigger for the WordPress plugin. The plugin pings this on
 * WooCommerce order/product changes (webhooks toggle) and on a WP-cron schedule
 * (incremental-sync toggle); both just ask the CRM to run an incremental PULL
 * from the Woo REST API — the CRM never writes back (charter: read-only).
 *
 * Authenticated by the publishable site key (same key the embed scripts use),
 * matched constant-time. Heavy work is debounced + deferred so the request
 * returns fast (WooCommerce webhooks time out quickly), and bursts of order
 * events collapse into a single sync.
 */
const DEBOUNCE_MS = 120_000; // at most one triggered sync per 2 minutes
let lastIngestAt = 0;

async function handle(req: NextRequest): Promise<Response> {
  const auth = await requireSiteKey(req);
  if (!auth.ok) return auth.response;

  // Return 200 (not an error) when there's nothing to do, so the plugin doesn't
  // treat it as a failure and back off / retry.
  if (!(await isWooConfigured())) return NextResponse.json({ ok: true, skipped: "woo not configured" });

  const now = Date.now();
  if (isSyncRunning() || now - lastIngestAt < DEBOUNCE_MS) {
    return NextResponse.json({ ok: true, debounced: true });
  }
  lastIngestAt = now;

  const work = (async () => {
    try {
      const result = await runSync({ type: "incremental", trigger: "scheduled" });
      if (result.status !== "success") return;
      // Durable intent BEFORE the recompute, and cleared only on success. A ping
      // that syncs new orders and then hits a recompute already in flight used to
      // leave those orders out of metrics and segments with nothing recording
      // that they were owed one.
      await markRecomputeNeeded();
      const startedAt = new Date();
      const { recompute } = await recomputeAndMaterialize("scheduled");
      if (recompute.status === "success") await markRecomputeSucceeded(startedAt);
    } catch (err) {
      console.error("[ingest/woo] sync failed:", err);
    }
  })();
  if (process.env.VERCEL) {
    const { waitUntil } = await import("@vercel/functions");
    waitUntil(work);
  } else {
    void work;
  }

  return NextResponse.json({ ok: true, triggered: true });
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
// WooCommerce sends a GET to verify a webhook delivery URL before activating it.
export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}
