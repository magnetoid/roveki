import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { guardPlugin } from "@/lib/plugins";
import { deleteSearch } from "@/lib/leadfinder/searches";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";

/** Delete a shared saved search (thread). Sales+ — it's a shared team tool and
 * the search can always be re-run. */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireRole(...ROLE_SETS.salesUp);
    const off = await guardPlugin("leadfinder");
    if (off) return off;
    const { id } = await params;
    await deleteSearch(Number(id));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[leadfinder/searches/delete] failed:" });
  }
}
