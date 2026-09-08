import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { getUserPreferences } from "@/lib/crm/preferences";
import { getGoogleCalendarConfig } from "@/lib/settings";
import { getGcalAccount } from "@/lib/gcal/accounts";

export const dynamic = "force-dynamic";

/** The signed-in user's own settings for the Quick-settings popup: preferences,
 * email signature and their personal Google Calendar connection. Self-scoped
 * (requireUser) — never returns other users' data. */
export async function GET() {
  try {
    const user = await requireUser();
    const [preferences, cfg, account] = await Promise.all([
      getUserPreferences(user.id),
      getGoogleCalendarConfig(),
      getGcalAccount(user.id),
    ]);
    return NextResponse.json({
      name: user.name,
      email: user.email,
      role: user.role,
      preferences,
      signatureHtml: user.signatureHtml ?? "",
      signatureText: user.signatureText ?? "",
      calendar: {
        appConfigured: cfg.verified, // Google OAuth app is set AND verified working
        connected: Boolean(account),
        email: account?.googleEmail ?? null,
        lastSyncedAt: account?.lastSyncedAt ? account.lastSyncedAt.toISOString() : null,
        lastError: account?.lastError ?? null,
      },
    });
  } catch (err) {
    return handleApiError(err, { tag: "[settings/me] failed:" });
  }
}
