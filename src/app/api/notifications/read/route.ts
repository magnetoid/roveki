import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { markRead } from "@/lib/messaging/notify";

export const dynamic = "force-dynamic";

// Pure laxness mirror of the old cast — the route's own checks do the validating.
const readSchema = z
  .object({
    ids: z.unknown().optional(), // route reads via Array.isArray(b.ids).map(Number)
    all: z.custom<boolean>().optional(), // route checks `b.all === true`
  })
  .passthrough();

/** Mark notifications read: `{ ids: number[] }` or `{ all: true }`. */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const parsed = await parseBody(req, readSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;

    if (b.all === true) {
      await markRead(user.id, "all");
      return NextResponse.json({ ok: true });
    }
    const ids = Array.isArray(b.ids) ? b.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
    if (ids.length === 0) return NextResponse.json({ error: "ids or all required" }, { status: 400 });
    await markRead(user.id, ids);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[notifications] mark read failed:" });
  }
}
