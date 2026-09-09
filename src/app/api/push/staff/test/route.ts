import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { sendStaffPush } from "@/lib/push";

export const dynamic = "force-dynamic";

/** Push a test notification to the caller's own subscribed devices. */
export async function POST() {
  try {
    const user = await requireUser();
    const { sent } = await sendStaffPush([user.id], {
      title: "Roveki CRM — test notification",
      body: "Push notifications are working on this device.",
      url: "/dashboard",
      tag: "staff_test",
    });
    if (!sent) {
      return NextResponse.json(
        { error: "Nothing sent — this device may not be subscribed yet." },
        { status: 400 },
      );
    }
    return NextResponse.json({ ok: true, sent });
  } catch (err) {
    return handleApiError(err);
  }
}
