import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole, AuthError } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { importContactsCsv, type CsvContactRow } from "@/lib/crm/contacts";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const MAX_ROWS = 5000;

const importSchema = z
  .object({ rows: z.unknown().optional() }) // route Array.isArray-checks + coerces each row itself
  .passthrough();

/** POST /api/customers/import — bulk-create contacts from CSV rows parsed client-side. */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const parsed = await parseBody(req, importSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    if (!Array.isArray(b.rows) || !b.rows.length) {
      return NextResponse.json({ error: "No rows to import." }, { status: 400 });
    }
    if (b.rows.length > MAX_ROWS) {
      return NextResponse.json(
        { error: `Too many rows — the import is capped at ${MAX_ROWS} per file.` },
        { status: 400 },
      );
    }
    const rows: CsvContactRow[] = b.rows.map((r) => {
      const o = (r ?? {}) as Record<string, unknown>;
      const s = (v: unknown) => (typeof v === "string" ? v : v == null ? null : String(v));
      return {
        email: s(o.email),
        firstName: s(o.firstName),
        lastName: s(o.lastName),
        phone: s(o.phone),
        company: s(o.company),
      };
    });

    const result = await importContactsCsv(rows, user.id);
    await audit({
      userId: user.id,
      action: "contact.import",
      entity: "customer",
      detail: { rows: rows.length, ...result },
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    const status = typeof (err as { status?: number })?.status === "number" ? (err as { status: number }).status : 500;
    if (status >= 500) console.error("[customers/import] failed:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "failed" }, { status });
  }
}
