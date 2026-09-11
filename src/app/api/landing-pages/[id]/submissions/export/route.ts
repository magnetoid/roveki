import { NextResponse, type NextRequest } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { guardPlugin } from "@/lib/plugins";
import { handleApiError } from "@/lib/net/api-error";
import { audit } from "@/lib/audit";
import { csvChunks, type CsvColumn } from "@/lib/export/csv";
import { getLandingPage } from "@/lib/landing/store";
import { listSubmissionsForExport, type LeadExportRow } from "@/lib/landing/stats";

export const dynamic = "force-dynamic";

/**
 * Every field a lead carries, including the consent record. The consent wording
 * and timestamp travel WITH the contact details on purpose: a lead list handed
 * to a colleague without the opt-in it was collected under is a GDPR problem
 * dressed as a spreadsheet.
 */
const LEAD_CSV_COLUMNS: CsvColumn<LeadExportRow>[] = [
  { header: "submitted_at", get: (r) => r.createdAt },
  { header: "email", get: (r) => r.email },
  { header: "name", get: (r) => r.name },
  { header: "phone", get: (r) => r.phone },
  { header: "company", get: (r) => r.company },
  { header: "message", get: (r) => r.message },
  { header: "consent_given", get: (r) => (r.consentGiven ? "yes" : "no") },
  { header: "consent_text", get: (r) => r.consentText },
  { header: "contact_key", get: (r) => r.customerKey },
  { header: "source_url", get: (r) => r.sourceUrl },
  { header: "ip", get: (r) => r.ip },
];

/**
 * Landing-page leads as CSV (manager+).
 *
 * Gated harder than the page that links to it: /landing-pages/[id] is sales+,
 * but this hands over raw lead PII — name, email, phone, employer, free-text
 * message and the submitting IP — and every other bulk export in the app is
 * managerUp. Audited as a data export for the same reason.
 */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp);
    const off = await guardPlugin("landing-pages");
    if (off) return off;

    const id = Number((await ctx.params).id);
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: "invalid id" }, { status: 400 });
    }
    const page = await getLandingPage(id);
    if (!page) return NextResponse.json({ error: "not found" }, { status: 404 });

    const rows = await listSubmissionsForExport(id);
    await audit({
      userId: user.id,
      action: "data.export",
      entity: "landing_page",
      entityId: id,
      detail: { count: rows.length },
    });

    // Streamed a chunk at a time like the segment export — a long-lived page's
    // lead list is unbounded, and `toCsv` would hold three copies of it at once.
    const encoder = new TextEncoder();
    const chunks = csvChunks(rows, LEAD_CSV_COLUMNS);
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
        "content-disposition": `attachment; filename="${page.slug}-leads.csv"`,
      },
    });
  } catch (err) {
    return handleApiError(err, {
      tag: "[landing-pages] lead export failed:",
      message: "Export failed — please try again.",
    });
  }
}
