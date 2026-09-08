import { NextRequest, NextResponse } from "next/server";
import { getSegment, getMembers } from "@/lib/segments/service";
import { csvChunks, CUSTOMER_CSV_COLUMNS } from "@/lib/export/csv";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp);
    const n = Number((await ctx.params).id);
    if (!Number.isInteger(n) || n <= 0) {
      return NextResponse.json({ error: "invalid id" }, { status: 400 });
    }
    const segment = await getSegment(n);
    if (!segment) return NextResponse.json({ error: "not found" }, { status: 404 });

    const { rows } = await getMembers(n, { limit: 100_000, offset: 0 });
    await audit({ userId: user.id, action: "data.export", entity: "segment", entityId: n, detail: { count: rows.length } });
    // Streamed like the full customer export: the 100k row cap above means a
    // large segment is the same order of magnitude as the whole contact base.
    const encoder = new TextEncoder();
    const chunks = csvChunks(rows, CUSTOMER_CSV_COLUMNS);
    const csv = new ReadableStream<Uint8Array>({
      pull(controller) {
        const next = chunks.next();
        if (next.done) controller.close();
        else controller.enqueue(encoder.encode(next.value));
      },
    });
    return new NextResponse(csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${segment.slug}.csv"`,
      },
    });
  } catch (err) {
    return handleApiError(err, { tag: "[segments/export] failed:", message: "Export failed — please try again." });
  }
}
