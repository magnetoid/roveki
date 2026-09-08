import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { runSync, isSyncRunning, type SyncType } from "@/lib/woo/sync";
import { recomputeAndMaterialize } from "@/lib/pipeline";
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
  if (!(await isWooConfigured())) {
    return NextResponse.json(
      { error: "WooCommerce is not configured. Add REST keys in Settings." },
      { status: 400 },
    );
  }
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
  if (type === "full" && process.env.VERCEL) {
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
  // On Vercel we hand it to waitUntil so it survives until done (bounded by
  // maxDuration) — a full 100k backfill won't fit there, so use `pnpm backfill`.
  const work = (async () => {
    try {
      const result = await runSync({ type, trigger: "manual" });
      if (result.status === "success") await recomputeAndMaterialize("manual");
    } catch (err) {
      console.error("[sync] background pipeline failed:", err);
    }
  })();

  if (process.env.VERCEL) {
    const { waitUntil } = await import("@vercel/functions");
    waitUntil(work);
  } else {
    void work;
  }

  return NextResponse.json({ started: true, type });
}
