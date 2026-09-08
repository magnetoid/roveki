/**
 * Append-only audit trail (§19). Never throws — a failed audit write must not
 * break the action it records; it logs and moves on.
 */
import { getDb } from "@/db";
import { auditLog } from "@/db/schema";
import { bustCache } from "@/lib/cache";

/** Entities whose mutations feed the Company-360 insights rollup (open tasks,
 * complaints, deals, notes, activity feed). Audit is the one seam EVERY CRM
 * mutation already passes through (charter: mutations are audited), so busting
 * here fixes the whole class — previously only a Woo sync or recompute dropped
 * `company:*`, and a just-added note/task lagged the panel by its TTL (audit C6). */
const COMPANY_FEED_ENTITIES = new Set([
  "customer",
  "company",
  "note",
  "deal",
  "task",
  "event",
  "complaint",
  "call",
  "sample",
  "opportunity",
  "message", // outbound sends audit entity="message"; keeps the company feed fresh (#28)
]);

/** Audit actions that only READ. They record who looked at what; they change no
 * data, so they must never invalidate a cache. Matched on the action's verb
 * suffix so a new read action is covered without touching this list. */
const READ_ACTIONS = new Set(["view", "read", "export", "list", "search", "download", "print"]);

export function isMutation(action: string): boolean {
  const verb = action.includes(".") ? action.slice(action.lastIndexOf(".") + 1) : action;
  return !READ_ACTIONS.has(verb);
}

export async function audit(entry: {
  userId?: number | null;
  action: string;
  entity?: string;
  entityId?: string | number;
  detail?: unknown;
  ip?: string | null;
}): Promise<void> {
  try {
    const db = await getDb();
    await db.insert(auditLog).values({
      userId: entry.userId ?? null,
      action: entry.action,
      entity: entry.entity ?? null,
      entityId: entry.entityId != null ? String(entry.entityId) : null,
      detail: (entry.detail ?? null) as never,
      ip: entry.ip ?? null,
    });
    // A READ never invalidates anything. This gate is on the ENTITY, and the
    // contact 360 audits `customer.view` on every page view — so opening any
    // contact was wiping company insights for the entire store, and (with Redis)
    // paying a blocking SCAN of the whole cache keyspace before the page could
    // render. On a slow or rate-limited Redis that is indistinguishable from the
    // page never loading.
    if (entry.entity && COMPANY_FEED_ENTITIES.has(entry.entity) && isMutation(entry.action)) {
      // Deliberately NOT awaited: this is an optimisation, and nothing about the
      // response depends on it. Awaiting put a cache sweep on the critical path
      // of every audited mutation.
      void bustCache("company").catch(() => {});
    }
  } catch (err) {
    console.error("[audit] failed to write:", err);
  }
}
