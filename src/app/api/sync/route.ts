import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isSyncRunning, type SyncType } from "@/lib/woo/sync";
import { recomputeAndMaterialize, runIngest, hasConfiguredSource } from "@/lib/pipeline";
import { isWooConfigured } from "@/lib/settings";
import { guardRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { parseBody } from "@/lib/net/parse-body";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Pure laxness mirror of the old cast — the route checks `body?.type === "full"`.
const syncSchema = z
  .object({
    type: z.custom<SyncType>().optional(), // route checks `body?.type === "full"`
  })
  .passthrough();

export async function POST(req: NextRequest) {
  const denied = await guardRole(...ROLE_SETS.managerUp);
  if (denied) return denied;
  // Refuse only when there is genuinely NOTHING to import. This used to check
  // WooCommerce alone, which meant a workspace connected to Omnisend but not to
  // a store got a hard 400 from the one button that imports anything — the
  // user-facing half of "Omnisend data is never pulled in".
  if (!(await hasConfiguredSource())) {
    return NextResponse.json(
      { error: "No data source is configured. Add WooCommerce or Omnisend credentials in Settings → Connectors." },
      { status: 400 },
    );
  }
  const wooConfigured = await isWooConfigured();
  if (isSyncRunning()) {
    return NextResponse.json({ started: false, alreadyRunning: true });
  }

  const parsed = await parseBody(req, syncSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const type: SyncType = body?.type === "full" ? "full" : "incremental";

  // A full re-import of a 100k-order store cannot finish inside a serverless
  // function — it dies at maxDuration leaving a stuck 'running' row. Refuse
  // up front instead of failing silently (see scripts/backfill.ts).
  // A full re-import of a large store can run for tens of minutes. It is fine on
  // this host — the server process is long-lived — but a hosted function would
  // be killed mid-run, leaving a stuck 'running' row. Kept as a guard for any
  // deployment that reintroduces a request time limit via SYNC_FULL_DISABLED.
  if (type === "full" && process.env.SYNC_FULL_DISABLED === "1" && wooConfigured) {
    return NextResponse.json(
      {
        error:
          "Full re-imports exceed the serverless time limit. Run `pnpm backfill` from a machine with the Neon DATABASE_URL in .env.local — incremental sync keeps working here.",
      },
      { status: 400 },
    );
  }

  // Run the pipeline in the background and report progress via /api/sync/status.
  // Locally (long-running Node server) it just continues after the response.
  // Detached: the server process outlives the request (bounded by
  // maxDuration) — a full 100k backfill won't fit there, so use `pnpm backfill`.
  const work = (async () => {
    try {
      // Every configured source, in registry order — the same routine the
      // scheduled pipeline runs, minus the push step (this button imports; it
      // must never write back to a source as a side effect).
      const { blocked } = await runIngest({ type, trigger: "manual" });
      if (!blocked) await recomputeAndMaterialize("manual");
    } catch (err) {
      console.error("[sync] background pipeline failed:", err);
    }
  })();

    // Fire-and-forget: the work continues on the long-lived server process.
    void work;

  return NextResponse.json({ started: true, type });
}
