import Link from "next/link";
import { RiArrowLeftLine } from "@/lib/icons/remix-shim";
import { requirePageUser } from "@/lib/session";
import { getGoogleCalendarConfig } from "@/lib/settings";
import { getGcalAccount, hasTasksScope, hasCalendarScope } from "@/lib/gcal/accounts";
import { CalendarSettings } from "@/components/settings/calendar-settings";

export const dynamic = "force-dynamic";

/** Personal Tasks tab — the Google Tasks half of the one Google-account connection
 * (Calendar has its own tab; connecting on either grants both capabilities). */
export default async function TasksSettingsPage() {
  const user = await requirePageUser();
  const [gcalCfg, gcalAccount] = await Promise.all([getGoogleCalendarConfig(), getGcalAccount(user.id)]);

  return (
    <div>
      <Link href="/" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <RiArrowLeftLine className="size-4" /> Back
      </Link>

      <div className="max-w-2xl space-y-4">
        <div>
          <h2 className="text-14p5 font-semibold">Personal tasks</h2>
          <p className="text-sm text-muted-foreground">
            Two-way sync the tasks assigned to you with <strong>Google Tasks</strong>, kept in a “Roveki CRM” list. Uses the same
            one-click Google connection as your calendar.
          </p>
        </div>
        <CalendarSettings
          isAdmin={user.role === "admin"}
          appReady={gcalCfg.verified}
          show={["tasks"]}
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
