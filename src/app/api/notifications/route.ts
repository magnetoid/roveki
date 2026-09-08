import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { listNotifications, unreadCount, deleteNotifications } from "@/lib/messaging/notify";

export const dynamic = "force-dynamic";

// Pure laxness mirror of the old cast — the route's own checks do the validating.
const deleteSchema = z
  .object({
    ids: z.custom<number[]>().optional(), // route reads via Array.isArray(b.ids)
    all: z.custom<boolean>().optional(), // route reads truthy `b.all`
  })
  .passthrough();

/** Remove notifications: { ids: [...] } for specific ones, or { all: true }. */
export async function DELETE(req: Request) {
  try {
    const user = await requireUser();
    const parsed = await parseBody(req, deleteSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    await deleteNotifications(user.id, b.all ? "all" : Array.isArray(b.ids) ? b.ids : []);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[notifications] delete failed:" });
  }
}

/** Latest notifications for the signed-in user (+ unread count). ?unread=1 filters to unread only. */
export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const url = new URL(req.url);
    const unreadOnly = url.searchParams.get("unread") === "1";
    const limitParam = Number(url.searchParams.get("limit"));
    const limit = Number.isInteger(limitParam) && limitParam > 0 ? limitParam : 10;

    const [items, unread] = await Promise.all([
      listNotifications(user.id, { unreadOnly, limit }),
      unreadCount(user.id),
    ]);
    return NextResponse.json({ notifications: items, unread });
  } catch (err) {
    return handleApiError(err, { tag: "[notifications] list failed:" });
  }
}
