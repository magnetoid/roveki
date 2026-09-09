import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { sendEmail, isEmailConfigured } from "@/lib/messaging";
import { audit } from "@/lib/audit";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";

/** Send a test email to the requesting admin to verify SMTP/Gmail (or Resend). */
export async function POST() {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    if (!user.email) {
      return NextResponse.json({ error: "Your account has no email address to test with." }, { status: 400 });
    }
    if (!(await isEmailConfigured())) {
      return NextResponse.json(
        { error: "Email isn't configured — add SMTP (Gmail) details above and Save first." },
        { status: 400 },
      );
    }
    const result = await sendEmail(
      user.email,
      "Roveki CRM — test email",
      "This is a test from your CRM. If you received it, outbound email is working.",
    );
    if (!result.ok) {
      return NextResponse.json({ error: result.error ?? "Send failed." }, { status: 502 });
    }
    await audit({ userId: user.id, action: "email.test", entity: "settings", detail: { to: user.email } });
    return NextResponse.json({ ok: true, to: user.email });
  } catch (err) {
    return handleApiError(err, { tag: "[email/test] POST failed:" });
  }
}
