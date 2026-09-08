import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { getCalendarEvents } from "@/lib/calendar/calendar";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const url = new URL(req.url);
    const from = new Date(url.searchParams.get("from") ?? "");
    const to = new Date(url.searchParams.get("to") ?? "");
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      return NextResponse.json({ error: "from/to required" }, { status: 400 });
    }
    const assignedUserId = url.searchParams.get("scope") === "me" ? user.id : undefined;
    const rawView = url.searchParams.get("view");
    const view = rawView === "shared" || rawView === "personal" ? rawView : "both";
    const events = await getCalendarEvents({
      from,
      to,
      assignedUserId,
      viewer: { userId: user.id, isAdmin: user.role === "admin", role: user.role },
      view,
    });
    return NextResponse.json({ events });
  } catch (err) {
    return handleApiError(err, { tag: "[calendar] events failed:" });
  }
}
