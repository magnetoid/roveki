import { NextRequest, NextResponse } from "next/server";
import { allCustomersForExport, type CustomerFilter } from "@/lib/analytics/queries";
import { csvChunks, CUSTOMER_CSV_COLUMNS } from "@/lib/export/csv";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

// Bulk customer PII export — restricted to admin/manager, and requireRole
// rejects deactivated accounts (a signed cookie alone is not enough).
export async function GET(req: NextRequest) {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp);
    const sp = req.nextUrl.searchParams;
    const filter: CustomerFilter = {
      search: sp.get("search") ?? undefined,
      lifecycle: sp.get("lifecycle") ?? undefined,
      band: sp.get("band") ?? undefined,
      rfm: sp.get("rfm") ?? undefined,
      reorder: sp.get("reorder") ?? undefined,
      segmentId: sp.get("segmentId") ? Number(sp.get("segmentId")) : undefined,
      from: sp.get("from") ?? undefined,
      to: sp.get("to") ?? undefined,
      sort: sp.get("sort") ?? undefined,
      dir: (sp.get("dir") as "asc" | "desc") ?? undefined,
    };
    const rows = await allCustomersForExport(filter);
    await audit({ userId: user.id, action: "data.export", entity: "customers", detail: { count: rows.length } });
    // Streamed rather than assembled. This is the biggest export in the app —
    // the whole contact base, unpaginated — and building it as one string held
    // the rows, a full grid of formatted cells and the finished file in memory
    // simultaneously, all growing together with the customer count.
    const encoder = new TextEncoder();
    const chunks = csvChunks(rows, CUSTOMER_CSV_COLUMNS);
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const next = chunks.next();
        if (next.done) controller.close();
        else controller.enqueue(encoder.encode(next.value));
      },
    });
    return new NextResponse(body, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="customers.csv"`,
      },
    });
  } catch (err) {
    return handleApiError(err, { tag: "[customers/export] failed:", message: "Export failed — please try again." });
  }
}
