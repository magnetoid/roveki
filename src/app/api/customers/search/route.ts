import { NextResponse } from "next/server";
import { requireUser, AuthError } from "@/lib/session";
import { searchCustomersForPicker } from "@/lib/crm/contact-search";

export const dynamic = "force-dynamic";

/**
 * Find a customer to start an order (or a conversation) for.
 *
 * The lookup itself is in @/lib/crm/contact-search — it matches on email, name,
 * company and phone, and the reasoning for its shape (including why it is a
 * UNION rather than an OR) is documented there.
 */
export async function GET(req: Request) {
  try {
    await requireUser();
    const q = new URL(req.url).searchParams.get("q") ?? "";
    const results = await searchCustomersForPicker(q);
    return NextResponse.json({ results });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ results: [] });
  }
}
