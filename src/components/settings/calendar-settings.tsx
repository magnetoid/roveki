"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  RiPlugLine,
  RiCalendar2Line,
  RiListCheck2,
  RiLoader4Line,
  RiRefreshLine,
  RiCheckboxCircleLine,
  RiErrorWarningLine,
} from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { SignInWithGoogle } from "@/components/sign-in-with-google";
import { cn } from "@/lib/utils";
import { formatRelative } from "@/lib/format";

interface Connected {
  email: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
  /** False when this Google grant is Mail-only (no Calendar scope) — the calendar
   * sync can't run and the user must reconnect Calendar. */
  calendarScopeGranted: boolean;
}
interface TasksState {
  sync: boolean;
  scopeGranted: boolean;
  syncedAt: string | null;
  error: string | null;
}

/**
 * Per-user Google connection: one "Connect Google" grants Calendar + Tasks. Shows
 * calendar two-way sync (always) and an opt-in Google Tasks sync. The Google *app*
 * credentials are configured by an admin in Super Admin → Google, not here.
 */
export function CalendarSettings({
  isAdmin,
  appReady,
  connected,
  tasks,
  show = ["calendar", "tasks"],
}: {
  isAdmin: boolean;
  /** The workspace Google OAuth app is set AND verified working. Only then does
   * the per-user Connect button appear. */
  appReady: boolean;
  connected: Connected | null;
  tasks: TasksState | null;
  /** Which capability cards to render — lets the separate Calendar and Tasks account
   * tabs each show only their own card while sharing the one Google-account header. */
  show?: ("calendar" | "tasks")[];
}) {
  const router = useRouter();
  const [syncing, setSyncing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tasksBusy, setTasksBusy] = useState(false);
  const [tasksSyncing, setTasksSyncing] = useState(false);

  // A full navigation on purpose: the route answers with a redirect to Google,
  // which the client router cannot follow.
  const connect = () => window.location.assign(new URL("/api/connectors/gcal/oauth/start", window.location.origin).href);

  async function syncNow() {
    setSyncing(true);
    try {
      const res = await fetch("/api/connectors/gcal/sync", { method: "POST" });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: { pulled: number; pushed: number; deleted: number }; error?: string };
      if (!res.ok || !d.ok) throw new Error(d.error ?? "Sync failed");
      const r = d.result;
      toast.success(r ? `Calendar synced — ${r.pulled} in, ${r.pushed} out${r.deleted ? `, ${r.deleted} removed` : ""}` : "Synced");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Sync failed");
    } finally {
      setSyncing(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    try {
      const res = await fetch("/api/connectors/gcal/disconnect", { method: "POST" });
      if (!res.ok) throw new Error("Could not disconnect");
      const d = (await res.json().catch(() => ({}))) as { gmailDisconnected?: boolean };
      toast.success(
        d.gmailDisconnected
          ? "Google disconnected — Calendar, Tasks and your Gmail mailbox (they share one connection)"
          : "Google disconnected",
      );
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not disconnect");
    } finally {
      setBusy(false);
    }
  }

  async function toggleTasks(enabled: boolean) {
    setTasksBusy(true);
    try {
      const res = await fetch("/api/connectors/gtasks/toggle", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; needsReconnect?: boolean; error?: string };
      if (res.status === 409 && d.needsReconnect) {
        toast.error("Reconnect Google to grant Tasks access.");
        return;
      }
      if (!res.ok || !d.ok) throw new Error(d.error ?? "Failed");
      toast.success(enabled ? "Google Tasks sync on" : "Google Tasks sync off");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setTasksBusy(false);
    }
  }

  async function syncTasksNow() {
    setTasksSyncing(true);
    try {
      const res = await fetch("/api/connectors/gtasks/sync", { method: "POST" });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: { pushed: number; pulled: number; changed: number }; error?: string };
      if (!res.ok || !d.ok) throw new Error(d.error ?? "Sync failed");
      const r = d.result;
      toast.success(r ? `Tasks synced — ${r.pushed} out, ${r.pulled} in${r.changed ? `, ${r.changed} updated` : ""}` : "Synced");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Sync failed");
    } finally {
      setTasksSyncing(false);
    }
  }

  return (
    <section className="rounded-xl border bg-card p-5">
      <div className="mb-3 flex items-center gap-2">
        <RiPlugLine className="size-5" />
        <h2 className="font-medium">Google account</h2>
      </div>

      {!appReady ? (
        <p className="text-sm text-muted-foreground">
          Connect your Google account for two-way <strong>Calendar</strong> and <strong>Tasks</strong> sync.{" "}
          {isAdmin ? (
            <>
              First set up and verify the Google app in{" "}
              <Link href="/admin/google" className="font-medium text-foreground underline">
                Super Admin → Google
              </Link>
              .
            </>
          ) : (
            "An admin needs to set up the Google app before you can connect."
          )}
        </p>
      ) : !connected ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            One click connects your Google Calendar and Google Tasks. Your Google events come in as private to you; events and
            tasks you create here sync out to your account.
          </p>
          <SignInWithGoogle href="/api/connectors/gcal/oauth/start" size="sm" />
        </div>
      ) : (
        <div className="space-y-5">
          {/* Connection header */}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <RiCheckboxCircleLine className="size-4 text-emerald-600 dark:text-emerald-400" />
            <span className="font-medium">Connected</span>
            {connected.email ? <span className="text-muted-foreground">· {connected.email}</span> : null}
            <Button size="xs" variant="ghost" className="ml-auto text-destructive hover:bg-destructive/10" onClick={disconnect} disabled={busy}>
              Disconnect
            </Button>
          </div>

          {/* Calendar */}
          {show.includes("calendar") ? (
          <div className="rounded-xl border p-3">
            <div className="mb-1.5 flex items-center gap-2">
              <RiCalendar2Line className="size-4 text-muted-foreground" />
              <span className="text-sm font-medium">Calendar</span>
              <span suppressHydrationWarning className="ml-auto text-xs text-muted-foreground">
                {connected.lastSyncedAt ? `Synced ${formatRelative(connected.lastSyncedAt)}` : "Not synced yet"}
              </span>
            </div>
            {!connected.calendarScopeGranted ? (
              <div className="space-y-2">
                <p className="inline-flex items-center gap-1 text-xs text-amber-600 dark:text-amber-400">
                  <RiErrorWarningLine className="size-3.5" /> This Google connection is authorized for Mail only. Reconnect to grant
                  Calendar access and enable sync.
                </p>
                <Button size="sm" variant="outline" onClick={connect}>
                  <RiPlugLine className="size-4" /> Reconnect Google
                </Button>
              </div>
            ) : (
              <>
                {connected.lastError ? (
                  <p className="mb-2 inline-flex items-center gap-1 text-xs text-rose-600 dark:text-rose-400">
                    <RiErrorWarningLine className="size-3.5" /> {connected.lastError}
                  </p>
                ) : null}
                <Button size="sm" variant="outline" onClick={syncNow} disabled={syncing}>
                  {syncing ? <RiLoader4Line className="size-4 animate-spin" /> : <RiRefreshLine className="size-4" />}
                  Sync calendar now
                </Button>
              </>
            )}
          </div>
          ) : null}

          {/* Tasks */}
          {show.includes("tasks") ? (
          <div className="rounded-xl border p-3">
            <div className="mb-1.5 flex items-center gap-2">
              <RiListCheck2 className="size-4 text-muted-foreground" />
              <span className="text-sm font-medium">Tasks</span>
              {tasks?.sync ? (
                <span suppressHydrationWarning className="ml-auto text-xs text-muted-foreground">
                  {tasks.syncedAt ? `Synced ${formatRelative(tasks.syncedAt)}` : "Not synced yet"}
                </span>
              ) : null}
            </div>

            {tasks && !tasks.scopeGranted ? (
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">
                  Your connection was made before Tasks was available. Reconnect to enable Google Tasks sync.
                </p>
                <Button size="sm" variant="outline" onClick={connect}>
                  <RiPlugLine className="size-4" /> Reconnect Google
                </Button>
              </div>
            ) : (
              <div className="space-y-2">
                <label className="flex items-center justify-between gap-3">
                  <span className="text-sm">
                    Sync my tasks with Google Tasks
                    <span className="block text-xs text-muted-foreground">
                      Two-way sync of the tasks assigned to you, in a &ldquo;Roveki CRM&rdquo; list.
                    </span>
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!!tasks?.sync}
                    disabled={tasksBusy}
                    onClick={() => toggleTasks(!tasks?.sync)}
                    className={cn(
                      "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors",
                      tasks?.sync ? "bg-primary" : "bg-input",
                      tasksBusy && "opacity-50",
                    )}
                  >
                    <span
                      className={cn(
                        "inline-block size-4 rounded-full bg-background shadow transition-transform",
                        tasks?.sync ? "translate-x-4" : "translate-x-0.5",
                      )}
                    />
                  </button>
                </label>
                {tasks?.sync ? (
                  <>
                    {tasks.error ? (
                      <p className="inline-flex items-center gap-1 text-xs text-rose-600 dark:text-rose-400">
                        <RiErrorWarningLine className="size-3.5" /> {tasks.error}
                      </p>
                    ) : null}
                    <Button size="sm" variant="outline" onClick={syncTasksNow} disabled={tasksSyncing}>
                      {tasksSyncing ? <RiLoader4Line className="size-4 animate-spin" /> : <RiRefreshLine className="size-4" />}
                      Sync tasks now
                    </Button>
                  </>
                ) : null}
              </div>
            )}
          </div>
          ) : null}

          <p className="text-xs text-muted-foreground">Syncs also run automatically on the daily cron.</p>
        </div>
      )}
    </section>
  );
}
