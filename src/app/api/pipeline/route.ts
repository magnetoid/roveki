import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { runPipeline } from "@/lib/pipeline";
import { isSyncRunning } from "@/lib/woo/sync";
import { guardRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";

export const dynamic = "force-dynamic";
export const maxDuration = 800;

// Pure laxness mirror of the old cast — the route checks `type === "full"`.
const pipelineSchema = z
  .object({
    type: z.custom<"full" | "incremental">().optional(), // route checks `body?.type === "full"`
  })
  .passthrough();

export async function POST(req: NextRequest) {
  const denied = await guardRole(...ROLE_SETS.managerUp);
  if (denied) return denied;
  const parsed = await parseBody(req, pipelineSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const type = body?.type === "full" ? "full" : "incremental";

  // A full re-import is long (re-pulls the whole history window + a second Woo
  // pass for contacts, then recompute + segments). Run it in the background and
  // report progress via the sync banner; the fast incremental run stays inline.
  if (type === "full") {
    // See /api/sync: a full re-import cannot finish inside a serverless function.
    if (process.env.VERCEL) {
      return NextResponse.json(
        {
          error:
            "Full re-imports exceed the serverless time limit. Run `pnpm backfill` from a machine — incremental sync keeps working here.",
        },
        { status: 400 },
      );
    }
    if (isSyncRunning()) return NextResponse.json({ started: false, alreadyRunning: true });
    const work = (async () => {
      try {
        await runPipeline({ type: "full", trigger: "manual" });
      } catch (err) {
        console.error("[pipeline] full re-import failed:", err);
      }
    })();
    if (process.env.VERCEL) {
      const { waitUntil } = await import("@vercel/functions");
      waitUntil(work);
    } else {
      void work;
    }
    return NextResponse.json({ started: true });
  }

  try {
    const result = await runPipeline({ type, trigger: "manual" });
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err, { tag: "[pipeline] POST failed:" });
  }
}
