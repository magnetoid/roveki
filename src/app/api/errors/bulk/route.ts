import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { errorLogs } from "@/db/schema";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const bulkSchema = z
  .object({
    action: z.unknown().optional(), // route checks === "seen_all" / "purge_resolved" itself
  })
  .passthrough();

/** Admin bulk triage: mark every new error seen, or clear out resolved ones. */
export async function POST(req: Request) {
  try {
    const admin = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, bulkSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const db = await getDb();

    if (b.action === "seen_all") {
      const rows = await db
        .update(errorLogs)
        .set({ status: "seen" })
        .where(eq(errorLogs.status, "new"))
        .returning({ id: errorLogs.id });
      await audit({ userId: admin.id, action: "error_log.seen_all", entity: "error_log", detail: { updated: rows.length } });
      return NextResponse.json({ ok: true, updated: rows.length });
    }

    if (b.action === "purge_resolved") {
      const rows = await db.delete(errorLogs).where(eq(errorLogs.status, "resolved")).returning({ id: errorLogs.id });
      await audit({ userId: admin.id, action: "error_log.purge_resolved", entity: "error_log", detail: { deleted: rows.length } });
      return NextResponse.json({ ok: true, deleted: rows.length });
    }

    return NextResponse.json({ error: "bad action" }, { status: 400 });
  } catch (err) {
    return handleApiError(err, { tag: "[api/errors] bulk failed:" });
  }
}
