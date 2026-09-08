import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole, AuthError } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import {
  createManualContact,
  linkChatSessionToCustomer,
  ContactExistsError,
} from "@/lib/crm/contacts";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const createContactSchema = z
  .object({
    email: z.unknown().optional(), // route coerces via String(b.email ?? "")
    firstName: z.string().optional(),
    lastName: z.string().optional(),
    phone: z.string().optional(),
    company: z.string().optional(),
    customerType: z.string().optional(),
    chatSessionId: z.unknown().optional(), // route coerces via Number(...)
  })
  .passthrough();

/** POST /api/customers — create a manual contact (optionally from a chat session). */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const parsed = await parseBody(req, createContactSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const email = String(b.email ?? "").trim();
    if (!email.includes("@")) {
      return NextResponse.json({ error: "A valid email is required." }, { status: 400 });
    }

    const key = await createManualContact(
      {
        email,
        firstName: b.firstName,
        lastName: b.lastName,
        phone: b.phone,
        company: b.company,
        customerType: b.customerType,
      },
      user.id,
    );

    const chatSessionId = Number(b.chatSessionId);
    const fromChat = Number.isInteger(chatSessionId) && chatSessionId > 0;
    if (fromChat) await linkChatSessionToCustomer(chatSessionId, key);

    await audit({
      userId: user.id,
      action: fromChat ? "contact.from_chat" : "contact.create",
      entity: "customer",
      entityId: key,
      detail: fromChat ? { email: key, chatSessionId } : { email: key },
    });
    return NextResponse.json({ ok: true, key });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    if (err instanceof ContactExistsError) {
      return NextResponse.json({ error: err.message, key: err.key }, { status: 409 });
    }
    const status = typeof (err as { status?: number })?.status === "number" ? (err as { status: number }).status : 500;
    if (status >= 500) console.error("[customers/create] failed:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "failed" }, { status });
  }
}
