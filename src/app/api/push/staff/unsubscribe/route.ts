import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { deleteStaffSubscription } from "@/lib/push";

export const dynamic = "force-dynamic";

// Pure laxness mirror of the old cast — the route's own `!b.endpoint` check validates.
const unsubscribeSchema = z
  .object({
    endpoint: z.custom<string>().optional(), // required-check + passed to deleteStaffSubscription
  })
  .passthrough();

/** Remove this browser's staff push subscription. */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const parsed = await parseBody(req, unsubscribeSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    if (!b.endpoint) return NextResponse.json({ error: "Missing endpoint." }, { status: 400 });
    await deleteStaffSubscription(user.id, b.endpoint);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
