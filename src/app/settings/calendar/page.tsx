import Link from "next/link";
import { RiArrowLeftLine } from "@/lib/icons/remix-shim";
import { requirePageUser } from "@/lib/session";
import { getGoogleCalendarConfig } from "@/lib/settings";
import { getGcalAccount, hasTasksScope, hasCalendarScope } from "@/lib/gcal/accounts";
import { CalendarSettings } from "@/components/settings/calendar-settings";

export const dynamic = "force-dynamic";

/** Personal Calendar tab — the calendar half of the one Google-account connection
 * (Tasks has its own tab; the shared connect/disconnect header appears on both). */
export default async function CalendarSettingsPage() {
  const user = await requirePageUser();
  const [gcalCfg, gcalAccount] = await Promise.all([getGoogleCalendarConfig(), getGcalAccount(user.id)]);

  return (
    <div>
      <Link href="/" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <RiArrowLeftLine className="size-4" /> Back
      </Link>

      <div className="max-w-2xl space-y-4">
        <div>
          <h2 className="text-14p5 font-semibold">Personal calendar</h2>
          <p className="text-sm text-muted-foreground">
            Connect your own Google account for two-way <strong>Calendar</strong> sync — your Google events come in as private to
            you, and events you create here sync back out. This is separate from the shared company calendar.
          </p>
        </div>
        <CalendarSettings
          isAdmin={user.role === "admin"}
          appReady={gcalCfg.verified}
          show={["calendar"]}
          connected={
            gcalAccount
              ? {
                  email: gcalAccount.googleEmail,
                  lastSyncedAt: gcalAccount.lastSyncedAt ? gcalAccount.lastSyncedAt.toISOString() : null,
                  lastError: gcalAccount.lastError,
                  calendarScopeGranted: hasCalendarScope(gcalAccount),
                }
              : null
          }
          tasks={
            gcalAccount
              ? {
                  sync: gcalAccount.tasksSync,
                  scopeGranted: hasTasksScope(gcalAccount),
                  syncedAt: gcalAccount.tasksSyncedAt ? gcalAccount.tasksSyncedAt.toISOString() : null,
                  error: gcalAccount.tasksSyncError,
                }
              : null
          }
        />
      </div>
    </div>
  );
}
