// src/lib/gtasks/sync.ts
//
// Two-way Google Tasks sync for one user (opt-in). Only real CRM tasks assigned to
// the user sync — note follow-ups and deal dates stay in the calendar view.
//  - PUSH  CRM → Google: open (or already-linked) tasks are inserted/patched into a
//          dedicated "Roveki CRM" Google Tasks list; completion propagates out.
//  - PULL  Google → CRM: tasks in that list update the mapped CRM task's done state;
//          tasks created in Google (no CRM mapping) become new CRM tasks for the user.
// Delete-propagation is out of scope (mirrors the calendar sync).
//
// Resilience (audit E1/E2/E3/E6):
//  - every PUSH item is fault-isolated — one poison task records an error and the
//    run continues (PULL always runs, state is always persisted);
//  - inserts are crash-reconciled via a `pending:<taskId>` marker written BEFORE
//    calling Google: a crash between the remote insert and the id-save leaves the
//    marker, and the next run adopts the orphaned Google task (matched by
//    title+due against the pre-fetched list) instead of inserting a duplicate;
//  - deletes only clear the mapping when Google confirmed (or the task is already
//    gone, 404/410) — a failed delete keeps the mapping so the task can't resurrect;
//  - the push watermark advances only on a clean run, so a failed patch retries
//    next run instead of being silently skipped forever.
import { and, eq, or, isNotNull } from "drizzle-orm";
import { getDb } from "@/db";
import { tasks, type Task } from "@/db/schema";
import { getGcalAccount, getValidAccessToken, setTasksSyncState, hasTasksScope } from "@/lib/gcal/accounts";
import { APP_NAME, APP_NAME_ALIASES } from "@/lib/brand";
import { listTaskLists, insertTaskList, listTasks, insertTask, patchTask, deleteTask, GTasksError, type GTask } from "./client";

const TASK_LIST_TITLE = APP_NAME;

/** googleTaskId marker written before a Google insert (audit E2). Unique per
 * task, never a real Google id, and never matched by the PULL's id lookup. */
const PENDING_PREFIX = "pending:";

export interface TasksSyncResult {
  pushed: number;
  pulled: number;
  changed: number; // completion-state flips applied to CRM tasks
  skipped?: true;
}

/** A CRM task is "done" only on an explicit done marker — an open task with no
 * completedAt is not done. */
function isDone(t: { status: string; completedAt: Date | null }): boolean {
  return t.completedAt != null || t.status === "done" || t.status === "completed";
}

function gBody(t: Task): Partial<GTask> {
  return {
    title: t.title,
    notes: t.body ?? undefined,
    status: isDone(t) ? "completed" : "needsAction",
    due: t.dueAt ? t.dueAt.toISOString() : undefined,
  };
}

/** Crash-reconcile fingerprint: Google only honours the DATE part of `due`. */
function fingerprint(title: string | undefined, due: string | Date | null | undefined): string {
  const day = due ? new Date(due).toISOString().slice(0, 10) : "";
  return `${(title ?? "").trim()}\u0000${day}`;
}

/** Google confirmed the task no longer exists — safe to drop the mapping. */
function isGone(e: unknown): boolean {
  return e instanceof GTasksError && (e.status === 404 || e.status === 410);
}

export async function syncUserTasks(userId: number): Promise<TasksSyncResult> {
  const account = await getGcalAccount(userId);
  if (!account || !account.active) throw new GTasksError("Google is not connected.", 400);
  if (!account.tasksSync) return { pushed: 0, pulled: 0, changed: 0, skipped: true };
  if (!hasTasksScope(account)) throw new GTasksError("Reconnect Google to grant Tasks access.", 403);

  // Watermark the run by its START, not its end: an edit made mid-sync then has
  // updatedAt >= this and is picked up next run (an end-time watermark would skip
  // it forever).
  const startedAt = new Date();
  const token = await getValidAccessToken(account);
  const db = await getDb();

  // 1) Ensure the dedicated list exists AND is still valid — self-heals if the
  //    user deleted or renamed it in Google (a stale cached id would 404 forever).
  const lists = await listTaskLists(token);
  let listId = account.taskListId && lists.some((l) => l.id === account.taskListId) ? account.taskListId : null;
  if (!listId) {
    const found = lists.find((l) => l.title != null && (APP_NAME_ALIASES as readonly string[]).includes(l.title));
    const list = found ?? (await insertTaskList(token, TASK_LIST_TITLE));
    listId = list.id;
    await setTasksSyncState(userId, { taskListId: listId });
  }

  let pushed = 0;
  let pulled = 0;
  let changed = 0;
  // First push failure of the run — recorded, surfaced via tasksSyncError, and
  // holds the push watermark back so the failed item retries next run.
  let pushError: string | null = null;

  // 2) Fetch Google's list ONCE, up front — the PULL consumes it below, and the
  //    PUSH uses it to crash-reconcile pending inserts (audit E2).
  const gItems: GTask[] = [];
  {
    let pageToken: string | undefined;
    for (let guard = 0; guard < 20; guard++) {
      const resp = await listTasks(token, listId, { showCompleted: true, showHidden: true, pageToken });
      gItems.push(...(resp.items ?? []));
      if (!resp.nextPageToken) break;
      pageToken = resp.nextPageToken;
    }
  }
  const mappedGoogleIds = new Set<string>();

  // 3) PUSH CRM → Google. Only this user's tasks; open ones, plus any already
  //    linked (so completing a task here propagates out). Skips the long tail of
  //    old, never-synced completed tasks. Each item is fault-isolated (audit E1).
  const crmTasks = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.assignedUserId, userId), or(eq(tasks.status, "open"), isNotNull(tasks.googleTaskId))));
  const crmGoogleIds = new Set(
    crmTasks.map((t) => t.googleTaskId).filter((id): id is string => !!id && !id.startsWith(PENDING_PREFIX)),
  );
  // Google tasks not linked to any CRM task — the adoption pool for crashed
  // inserts. Keyed by fingerprint to a LIST: two orphans can share a title+due
  // (e.g. two "Call back" tasks due the same day), and a plain Map overwrote the
  // first — so a second pending CRM task couldn't adopt it and instead inserted a
  // DUPLICATE Google task, with the stranded orphan re-imported as a new CRM task
  // on PULL (audit #18).
  const unmappedByFp = new Map<string, GTask[]>();
  for (const g of gItems) {
    if (g.id && !crmGoogleIds.has(g.id) && !g.deleted && !g.hidden) {
      const fp = fingerprint(g.title, g.due ?? null);
      const list = unmappedByFp.get(fp);
      if (list) list.push(g);
      else unmappedByFp.set(fp, [g]);
    }
  }

  for (const t of crmTasks) {
    try {
      const pending = !!t.googleTaskId?.startsWith(PENDING_PREFIX);
      // A cancelled task must not linger as an open Google to-do — remove it there.
      // Only drop the mapping when Google CONFIRMED the delete (or it's already
      // gone) — clearing it on failure resurrected the task via the next PULL
      // (audit E3). A pending marker has no remote task; just clear it.
      if (t.status === "cancelled") {
        if (t.googleTaskId && !pending) {
          try {
            await deleteTask(token, listId, t.googleTaskId);
            await db.update(tasks).set({ googleTaskId: null }).where(eq(tasks.id, t.id));
          } catch (e) {
            if (isGone(e)) await db.update(tasks).set({ googleTaskId: null }).where(eq(tasks.id, t.id));
            else throw e;
          }
        } else if (pending) {
          await db.update(tasks).set({ googleTaskId: null }).where(eq(tasks.id, t.id));
        }
        continue;
      }
      if (!t.googleTaskId || pending) {
        // Crash-reconcile (audit E2): a pending marker means a previous run may
        // have created the Google task but died before saving its id. Adopt the
        // matching unlinked Google task instead of inserting a duplicate.
        if (pending) {
          const fp = fingerprint(t.title, t.dueAt);
          const pool = unmappedByFp.get(fp);
          const orphan = pool?.shift(); // take ONE — same-fp orphans stay adoptable
          if (orphan?.id) {
            await db.update(tasks).set({ googleTaskId: orphan.id }).where(eq(tasks.id, t.id));
            mappedGoogleIds.add(orphan.id);
            if (pool && pool.length === 0) unmappedByFp.delete(fp);
            pushed += 1;
            continue;
          }
        }
        // Marker BEFORE the remote call — the crash window between insert and
        // id-save is now detectable instead of silently duplicating.
        await db.update(tasks).set({ googleTaskId: `${PENDING_PREFIX}${t.id}` }).where(eq(tasks.id, t.id));
        const g = await insertTask(token, listId, gBody(t));
        await db.update(tasks).set({ googleTaskId: g.id }).where(eq(tasks.id, t.id));
        if (g.id) mappedGoogleIds.add(g.id);
        pushed += 1;
      } else if (account.tasksSyncedAt && t.updatedAt && t.updatedAt.getTime() > account.tasksSyncedAt.getTime()) {
        // Direct call, NOT fire-and-forget: a swallowed patch + an advanced
        // watermark meant a CRM edit silently never reached Google (audit E6).
        await patchTask(token, listId, t.googleTaskId, gBody(t));
        // Mark it pushed THIS run: gItems was snapshotted before this patch, so it
        // still shows the pre-push status. Without this, the PULL below reads the
        // stale status and reverts the change we just pushed (e.g. a CRM
        // completion flipped back to open), oscillating forever (audit #4).
        mappedGoogleIds.add(t.googleTaskId);
        pushed += 1;
      }
    } catch (e) {
      pushError ??= `task ${t.id}: ${e instanceof Error ? e.message : String(e)}`;
      continue;
    }
  }

  // 4) PULL Google → CRM, over the list fetched up front.
  for (const g of gItems) {
    if (!g.id) continue;
    const gDone = g.status === "completed";
    const [existing] = await db
      .select({ id: tasks.id, status: tasks.status, completedAt: tasks.completedAt })
      .from(tasks)
      .where(eq(tasks.googleTaskId, g.id))
      .limit(1);
    if (existing && !mappedGoogleIds.has(g.id)) {
      // Only propagate a completion-state change (avoids clobbering CRM edits),
      // and never for a task THIS run just pushed to Google — gItems is stale for
      // those, so propagating would undo the push (audit #4).
      if (gDone !== isDone(existing)) {
        await db
          .update(tasks)
          .set({ status: gDone ? "completed" : "open", completedAt: gDone ? new Date() : null, updatedAt: new Date() })
          .where(eq(tasks.id, existing.id));
        changed += 1;
      }
    } else if (!g.deleted && !g.hidden && !mappedGoogleIds.has(g.id)) {
      // Created in Google → mirror into the CRM as this user's task. onConflict
      // (unique googleTaskId) makes a concurrent run / retry a no-op, not a dupe.
      const ins = await db
        .insert(tasks)
        .values({
          title: g.title || "(no title)",
          type: "follow_up",
          status: gDone ? "completed" : "open",
          dueAt: g.due ? new Date(g.due) : null,
          assignedUserId: userId,
          createdBy: userId,
          body: g.notes ?? null,
          completedAt: gDone ? new Date() : null,
          googleTaskId: g.id,
        })
        .onConflictDoNothing({ target: tasks.googleTaskId })
        .returning({ id: tasks.id });
      if (ins.length) pulled += 1;
    }
  }

  // 5) Persist state. On a push failure keep the previous watermark so the
  //    failed item's edit window is retried next run (audit E6); the error is
  //    stored either way so the UI/ops can see it.
  await setTasksSyncState(userId, {
    ...(pushError ? {} : { tasksSyncedAt: startedAt }),
    tasksSyncError: pushError,
  });
  return { pushed, pulled, changed };
}
