import { NextRequest, NextResponse } from "next/server";
import { requireUser, AuthError } from "@/lib/session";
import { getPresenceFor } from "@/lib/runtime/presence";

export const dynamic = "force-dynamic";

/** Is this one contact (by email) on the store right now? Used by the 360 dot. */
export async function GET(req: NextRequest) {
  try {
    await requireUser();
    const email = req.nextUrl.searchParams.get("email");
    if (!email) return NextResponse.json({ online: false });
    const p = await getPresenceFor(email);
    return NextResponse.json(
      p ? { online: true, page: p.page ?? null, title: p.title ?? null, at: p.at } : { online: false },
    );
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ online: false });
  }
}
