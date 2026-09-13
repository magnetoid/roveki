/**
 * Enrollment: which customers a trigger selects, and putting the new ones on
 * an automation without ever enrolling the same customer twice.
 */
import { and, eq, inArray } from "drizzle-orm";
import { getClient, getDb } from "@/db";
import { automationEnrollments } from "@/db/schema";
import type { Automation } from "@/db/schema";
import { matchingKeys } from "@/lib/segments/evaluate";
import { anniversaryKeys, wallDateKey, DEFAULT_TZ } from "@/lib/automation/send-window";
import type { SegmentCriteria } from "@/lib/segments/types";
import type { AutomationTrigger } from "@/lib/automation/types";

/* ------------------------------------------------------------------ */
/* Enrollment                                                          */
/* ------------------------------------------------------------------ */

/**
 * Candidate customer keys for a trigger (segment/event). `manual` enrolls via API, not here.
 *
 * `eventsFromAt` is the automation's switch-on moment, and is REQUIRED by the
 * store_event branch — see the comment there for why matching nothing is the
 * safe failure and matching everything is not.
 */
export async function triggerCandidates(trigger: AutomationTrigger, eventsFromAt?: Date | null): Promise<string[]> {
  if (trigger.type === "segment") {
    let criteria: SegmentCriteria | undefined = trigger.criteria;
    if (!criteria && trigger.segmentId) {
      const { rows } = await getClient().query<{ criteria: SegmentCriteria }>(
        "select criteria from segments where id = $1",
        [trigger.segmentId],
      );
      criteria = rows[0]?.criteria;
    }
    if (!criteria) return [];
    return matchingKeys(criteria);
  }
  if (trigger.type === "event") {
    if (trigger.event === "reorder_due") {
      const { rows } = await getClient().query<{ customer_key: string }>(
        "select customer_key from customer_metrics where reorder_status in ('overdue','due_soon')",
      );
      return rows.map((r) => r.customer_key);
    }
    if (trigger.event === "lifecycle_change" && trigger.toStage) {
      const { rows } = await getClient().query<{ customer_key: string }>(
        "select customer_key from customer_metrics where lifecycle_stage = $1",
        [trigger.toStage],
      );
      return rows.map((r) => r.customer_key);
    }
    if (trigger.event === "tag_added" && trigger.tag) {
      const { rows } = await getClient().query<{ customer_key: string }>(
        "select customer_key from customer_tags where tag = $1",
        [trigger.tag],
      );
      return rows.map((r) => r.customer_key);
    }
    if (trigger.event === "store_event" && trigger.storeEvent) {
      // THE `eventsFromAt` BOUND IS NOT OPTIONAL. Every other trigger here asks
      // about the present, so switching one on can only match today's state. A
      // store event is a stream and store_events keeps thirteen months — without
      // the bound, enabling "when an order is paid, thank them" would enrol every
      // customer who paid in the last year and thank them for an order they
      // placed months ago. The enrollment de-dup below stops the SECOND send,
      // never the first flood.
      //
      // No eventsFromAt means the automation predates this column: match nothing
      // rather than everything. Failing closed here costs one manual re-enable;
      // failing open costs a year of unsolicited email.
      if (!eventsFromAt) return [];
      const { rows } = await getClient().query<{ customer_key: string }>(
        `select distinct customer_key from store_events
          where event = $1
            and customer_key is not null
            and occurred_at >= $2`,
        [trigger.storeEvent, eventsFromAt.toISOString()],
      );
      return rows.map((r) => r.customer_key);
    }
  }
  if (trigger.type === "date" && trigger.date === "first_order_anniversary") {
    // Daily-tick only (shouldEnroll keeps "date" off the fast event tick).
    // ≥360 days old so this year's brand-new customers don't all "anniversary"
    // the day their metrics land.
    const keys = anniversaryKeys(new Date(), trigger.daysBefore ?? 0, DEFAULT_TZ);
    const { rows } = await getClient().query<{ customer_key: string }>(
      `select customer_key from customer_metrics
        where first_order_at is not null
          and first_order_at <= now() - interval '360 days'
          and to_char(first_order_at at time zone 'Europe/London', 'MM-DD') = any($1)`,
      [keys],
    );
    return rows.map((r) => r.customer_key);
  }
  return [];
}

/** Enroll new matching customers, deduped against active/completed rows. Returns the count enrolled. */
export async function enrollNew(a: Automation, cap = 2000): Promise<number> {
  const trigger = a.trigger as AutomationTrigger;
  if (trigger.type === "manual") return 0;
  const reEnter = "reEnter" in trigger ? Boolean(trigger.reEnter) : false;

  const candidates = await triggerCandidates(trigger, a.eventsFromAt ?? null);
  if (candidates.length === 0) return 0;

  const db = await getDb();
  // Existing rows for these candidates on this automation.
  const existing = await db
    .select({ customerKey: automationEnrollments.customerKey, status: automationEnrollments.status, enrolledAt: automationEnrollments.enrolledAt })
    .from(automationEnrollments)
    .where(and(eq(automationEnrollments.automationId, a.id), inArray(automationEnrollments.customerKey, candidates)));

  const blocked = new Set<string>();
  for (const r of existing) {
    if (r.status === "enrolled" || r.status === "waiting") blocked.add(r.customerKey);
    else if (!reEnter) blocked.add(r.customerKey); // completed/exited and re-entry off
  }
  // Date triggers: the daily tick can run more than once a day (manual runs,
  // deploys). An enrollment created TODAY blocks re-entry regardless of status,
  // so a short flow that completed this morning can't re-enroll tonight.
  if (trigger.type === "date") {
    const today = wallDateKey(new Date());
    for (const r of existing) {
      if (r.enrolledAt && wallDateKey(r.enrolledAt) === today) blocked.add(r.customerKey);
    }
  }
  const fresh = candidates.filter((k) => !blocked.has(k)).slice(0, cap);
  if (fresh.length === 0) return 0;

  // If re-entry is allowed, clear prior completed/exited rows so the unique index lets us re-insert.
  if (reEnter) {
    await db
      .delete(automationEnrollments)
      .where(
        and(
          eq(automationEnrollments.automationId, a.id),
          inArray(automationEnrollments.customerKey, fresh),
          inArray(automationEnrollments.status, ["completed", "exited"]),
        ),
      );
  }

  const now = new Date();
  await db
    .insert(automationEnrollments)
    .values(fresh.map((customerKey) => ({ automationId: a.id, customerKey, status: "enrolled" as const, currentStepIndex: 0, wakeAt: now })))
    .onConflictDoNothing({ target: [automationEnrollments.automationId, automationEnrollments.customerKey] });

  return fresh.length;
}
