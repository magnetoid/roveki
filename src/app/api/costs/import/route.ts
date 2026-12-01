import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { importCostsCsv, COST_OF_GOODS_ENABLED, COST_OF_GOODS_DISABLED_REASON } from "@/lib/billing/costs";
import { audit } from "@/lib/audit";
import { bustCache } from "@/lib/cache";
import { guardPlugin } from "@/lib/plugins";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const importSchema = z
  .object({
    csv: z.unknown().optional(), // route coerces via String(b.csv ?? "") and 400s when blank
  })
  .passthrough();

export async function POST(req: Request) {
  const off = await guardPlugin("store");
  if (off) return off;
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    // Enforced HERE, not only by hiding the tab. A feature switched off in the
    // navigation and left live at the endpoint is not switched off — the CSV
    // importer is a plain authenticated POST, and this is the only thing that
    // actually stops costs entering the database.
    if (!COST_OF_GOODS_ENABLED) {
      return NextResponse.json({ error: COST_OF_GOODS_DISABLED_REASON }, { status: 403 });
    }
    const parsed = await parseBody(req, importSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const csv = String(b.csv ?? "");
    if (!csv.trim()) return NextResponse.json({ error: "Paste or upload a CSV." }, { status: 400 });

    const result = await importCostsCsv(csv, user.id);
    // product_cost feeds the margin column of the product leaderboard, which is
    // cached. Without this an admin re-importing a cost CSV sees unchanged
    // margins until the TTL lapses, and imports again.
    await bustCache("analytics");
    await audit({
      userId: user.id,
      action: "cost.import",
      entity: "product_cost",
      detail: { matched: result.matched, invalid: result.invalid, unmatched: result.unmatched.length },
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return handleApiError(err, { tag: "[costs] import failed:" });
  }
}
