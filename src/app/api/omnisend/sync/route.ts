import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { audit } from "@/lib/audit";
import { getClient } from "@/db";
import { isOmnisendConfigured } from "@/lib/settings";
import { runOmnisendPull, isOmnisendPullRunning } from "@/lib/omnisend/pull";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Start a read-only Omnisend pull (admin). Runs in the background and reports
 * progress via GET; the response returns immediately so a large contact base
 * can't time out the request. Reads only (GET / local) — the write switch is
 * never touched.
 */
export async function POST() {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    if (!(await isOmnisendConfigured())) {
      return NextResponse.json(
        { error: "Omnisend is not configured. Add an API key in Settings → Connectors." },
        { status: 400 },
      );
    }
    if (isOmnisendPullRunning()) {
      return NextResponse.json({ started: false, alreadyRunning: true });
    }

    await audit({ userId: user.id, action: "omnisend.pull", entity: "omnisend", entityId: "sync" });

    // Run in the background; surface progress via GET /api/omnisend/sync.
    const work = (async () => {
      try {
        await runOmnisendPull({ trigger: "manual" });
      } catch (err) {
        console.error("[omnisend-pull] background pull failed:", err);
      }
    })();
    if (process.env.VERCEL) {
      const { waitUntil } = await import("@vercel/functions");
      waitUntil(work);
    } else {
      void work;
    }

    return NextResponse.json({ started: true });
  } catch (err) {
    return handleApiError(err, { tag: "[omnisend/sync] POST failed:" });
  }
}

/** Live status for the Data-tab banner: enriched-contact count + latest pull. */
export async function GET() {
  try {
    await requireRole(...ROLE_SETS.adminOnly);
    const c = getClient();
    const contacts =
      (await c.query<{ n: number }>(`SELECT count(*)::int n FROM omnisend_contacts`)).rows[0]?.n ?? 0;
    const { rows } = await c.query(
      `SELECT id, status, trigger, started_at AS "startedAt", finished_at AS "finishedAt",
              duration_ms AS "durationMs", stats, error,
              EXTRACT(EPOCH FROM (coalesce(finished_at, now()) - started_at))::int AS seconds
         FROM sync_runs WHERE type = 'omnisend' ORDER BY started_at DESC LIMIT 1`,
    );
    return NextResponse.json({ running: isOmnisendPullRunning(), contacts, run: rows[0] ?? null });
  } catch (err) {
    return handleApiError(err, { tag: "[omnisend/sync] GET failed:" });
  }
}
