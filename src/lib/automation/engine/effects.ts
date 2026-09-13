/**
 * The real, database-backed effects — `defaultDeps()` and the two lookups
 * (recipient address, template variables) that other modules reuse.
 */
import { and, eq } from "drizzle-orm";
import { getClient, getDb } from "@/db";
import {
  automationEnrollments,
  automationActions,
  messages,
  tasks,
} from "@/db/schema";
import { sendEmail, sendToCustomer, type MessageChannel } from "@/lib/messaging";
import { canContact } from "@/lib/messaging/consent";
import { decorateAutomationEmail } from "@/lib/messaging/email-tracking";
import { publicBaseUrl } from "@/lib/settings";
import { looksLikeHtml } from "@/lib/html";
import { addTag } from "@/lib/crm/tags";
import { renderTemplate } from "@/lib/messaging/templates";
import { matchesKey } from "@/lib/segments/evaluate";
import { audit } from "@/lib/audit";
import { notifySafe } from "@/lib/messaging/notify";

import { type EngineDeps, SUBJECT_FALLBACK } from "./deps";
/* ------------------------------------------------------------------ */
/* Real (DB-backed) effects                                           */
/* ------------------------------------------------------------------ */

/** Email → metrics.email (or the key itself); sms/whatsapp → contact phone; telegram → broadcast. */
export async function resolveRecipient(customerKey: string, channel: MessageChannel): Promise<string | null> {
  if (channel === "telegram") return "broadcast";
  if (channel === "email") {
    if (customerKey.includes("@")) return customerKey;
    const { rows } = await getClient().query<{ email: string | null }>(
      "select email from customer_metrics where customer_key = $1",
      [customerKey],
    );
    return rows[0]?.email ?? null;
  }
  const { rows } = await getClient().query<{ phone: string | null }>(
    "select phone from customer_contact where customer_key = $1",
    [customerKey],
  );
  return rows[0]?.phone ?? null;
}

/** Personalization vars for a customer — shared with campaigns. Back-compat
 * {name}/{clinic}/{product} keep friendly defaults; the raw fields
 * ({first_name}, {company}, {email}, …) pair with renderTemplate's
 * {token|fallback} form. */
export async function buildTemplateVars(customerKey: string): Promise<Record<string, string>> {
  const { rows } = await getClient().query<{
    first_name: string | null;
    last_name: string | null;
    email: string | null;
    company: string | null;
    city: string | null;
    country: string | null;
    recency_days: number | null;
  }>(
    // recency_days is one more column on a row this query already reads — the
    // alternative, a join against customer_product_stats for a "usual products"
    // list, would be a per-recipient extra query inside the send loop and is
    // deliberately not here.
    `select cm.first_name, cm.last_name, cm.email, cm.recency_days, cc.company, cc.city, cc.country
       from customer_metrics cm
       left join customer_contact cc on cc.customer_key = cm.customer_key
      where cm.customer_key = $1`,
    [customerKey],
  );
  const r = rows[0];
  const first = r?.first_name?.trim() ?? "";
  const last = r?.last_name?.trim() ?? "";
  const company = r?.company?.trim() ?? "";
  return {
    name: first || "there",
    clinic: company || "your clinic",
    product: "",
    first_name: first,
    last_name: last,
    full_name: [first, last].filter(Boolean).join(" "),
    email: r?.email ?? "",
    company,
    city: r?.city?.trim() ?? "",
    country: r?.country?.trim() ?? "",
    // Blank rather than "0" when they have never ordered: renderTemplate then
    // falls back to whatever the copy asked for ("{days_since_order|a while}"),
    // where a literal 0 would read as "ordered today".
    days_since_order: r?.recency_days == null ? "" : String(r.recency_days),
  };
}

export let cachedSystemUser: number | null = null;
export let cachedSystemUserAt = 0;
export const SYSTEM_USER_TTL_MS = 5 * 60_000;
export async function systemUserId(): Promise<number | null> {
  // Re-resolve periodically so a removed first-admin doesn't stay pinned as the
  // attribution user for automation-created tasks/messages forever.
  if (cachedSystemUser != null && Date.now() - cachedSystemUserAt < SYSTEM_USER_TTL_MS) return cachedSystemUser;
  const { rows } = await getClient().query<{ id: number }>(
    "select id from users where role = 'admin' and active = true order by id limit 1",
  );
  cachedSystemUser = rows[0]?.id ?? null;
  cachedSystemUserAt = Date.now();
  return cachedSystemUser;
}

/** Build the real effects bound to the DB + messaging + a system actor. */
export function defaultDeps(
  systemUser: number,
  shapeSendTime?: EngineDeps["shapeSendTime"],
  timezone?: string,
): EngineDeps {
  return {
    now: () => new Date(),
    shapeSendTime,
    timezone,
    matchesCondition: (customerKey, step) => matchesKey(step.criteria, customerKey),
    canContact: (customerKey, channel) => canContact(customerKey, channel),
    resolveRecipient,
    async renderBody(customerKey, step) {
      const vars = await buildTemplateVars(customerKey);
      return {
        subject: step.subject ? renderTemplate(step.subject, vars) : SUBJECT_FALLBACK,
        body: renderTemplate(step.body, vars),
      };
    },
    async send(channel, to, subject, body, customerKey, actionId) {
      const db = await getDb();
      // Row-first (audit #14): commit the timeline row as 'queued' BEFORE the
      // provider call, so a crash between the send and the record can't leave a
      // delivered message missing from the customer's timeline. The row keeps the
      // UNDECORATED body; decoration is applied to the outgoing copy only.
      const [row] = await db
        .insert(messages)
        .values({
          customerKey,
          channel,
          direction: "out",
          toAddr: to,
          subject: channel === "email" ? subject : null,
          body,
          userId: systemUser,
          status: "queued",
        })
        .returning({ id: messages.id });

      let res;
      if (channel === "email") {
        // Engagement tracking + one-click unsubscribe, keyed by the action row
        // (token kind "a"). Skipped when no public base URL is configured
        // (bare local dev) — tracking URLs that can't resolve would break
        // images/links. Shared with the approval path (store.ts) via
        // decorateAutomationEmail so the two dispatches can never diverge (G9).
        const base = actionId ? await publicBaseUrl() : "";
        const decorated = actionId
          ? decorateAutomationEmail(base, actionId, body, looksLikeHtml(body))
          : { body };
        res = await sendEmail(to, subject, decorated.body, decorated.headers ? { headers: decorated.headers } : undefined);
      } else {
        res = await sendToCustomer(channel, to, body);
      }

      await db
        .update(messages)
        .set({
          status: res.ok ? "sent" : "failed",
          externalId: res.id ?? null,
          error: res.ok ? null : (res.error ?? null),
        })
        .where(eq(messages.id, row.id));
      if (res.ok) {
        await audit({ userId: systemUser, action: "automation.send", entity: "customer", entityId: customerKey, detail: { channel } });
      }
      return { ok: res.ok, messageId: row?.id, error: res.error };
    },
    addTag: (customerKey, tag) => addTag(customerKey, tag, systemUser),
    async createTask(customerKey, step) {
      const db = await getDb();
      const dueAt = step.dueInDays ? new Date(Date.now() + step.dueInDays * 86_400_000) : null;
      const [row] = await db
        .insert(tasks)
        .values({
          customerKey,
          title: step.title,
          type: step.taskType || "follow_up",
          priority: step.priority || "normal",
          status: "open",
          dueAt,
          assignedUserId: systemUser,
          createdBy: systemUser,
          body: step.body || "Created by automation.",
        })
        .returning({ id: tasks.id });
      return row!.id;
    },
    async recordAction(enrollmentId, automationId, customerKey, input) {
      const db = await getDb();
      const [row] = await db
        .insert(automationActions)
        .values({
          automationId,
          enrollmentId,
          customerKey,
          stepIndex: input.stepIndex,
          kind: input.kind,
          channel: input.channel ?? null,
          status: input.status,
          payload: input.payload,
          messageId: input.messageId ?? null,
          taskId: input.taskId ?? null,
          scheduledFor: input.status === "pending_approval" ? new Date() : null,
          sentAt: input.status === "sent" ? new Date() : null,
        })
        .onConflictDoNothing({ target: [automationActions.enrollmentId, automationActions.stepIndex] })
        .returning({ id: automationActions.id });
      if (row) {
        // A new draft is waiting for a human — ping admins + managers. Wrapped so
        // a notify failure can never break the automation run.
        if (input.status === "pending_approval") {
          try {
            const { rows: staff } = await getClient().query<{ id: number }>(
              "select id from users where active and role in ('admin','manager')",
            );
            const { rows: auto } = await getClient().query<{ name: string }>(
              "select name from automations where id = $1",
              [automationId],
            );
            await notifySafe(
              staff.map((u) => u.id),
              {
                type: "approval_pending",
                title: `Automation draft awaiting approval${auto[0]?.name ? `: ${auto[0].name}` : ""}`,
                body: `A ${input.channel ?? "message"} draft for ${customerKey} needs review before it can send.`,
                href: "/automation/approvals",
                // The body names the customer and the href doesn't, so without
                // this the row holds their address with nothing to erase it by.
                about: customerKey,
              },
            );
          } catch (err) {
            console.error("[automation] approval notification failed:", err);
          }
        }
        return { id: row.id, inserted: true };
      }
      // Conflict — fetch the existing row's id.
      const existing = await db
        .select({ id: automationActions.id })
        .from(automationActions)
        .where(and(eq(automationActions.enrollmentId, enrollmentId), eq(automationActions.stepIndex, input.stepIndex)))
        .limit(1);
      return { id: existing[0]!.id, inserted: false };
    },
    async updateAction(actionId, patch) {
      const db = await getDb();
      await db
        .update(automationActions)
        .set({
          status: patch.status,
          messageId: patch.messageId ?? undefined,
          taskId: patch.taskId ?? undefined,
          error: patch.error ?? null,
          payload: patch.payload ?? undefined,
          sentAt: patch.sentAt ?? undefined,
        })
        .where(eq(automationActions.id, actionId));
    },
    async setWaiting(enrollmentId, nextIndex, wakeAt) {
      const db = await getDb();
      await db
        .update(automationEnrollments)
        .set({ status: "waiting", currentStepIndex: nextIndex, wakeAt, updatedAt: new Date(), lastError: null })
        .where(eq(automationEnrollments.id, enrollmentId));
    },
    async blockOnApproval(enrollmentId, stepIndex, actionId) {
      const db = await getDb();
      await db
        .update(automationEnrollments)
        .set({ status: "enrolled", currentStepIndex: stepIndex, wakeAt: null, blockedActionId: actionId, updatedAt: new Date() })
        .where(eq(automationEnrollments.id, enrollmentId));
    },
    async complete(enrollmentId) {
      const db = await getDb();
      await db
        .update(automationEnrollments)
        .set({ status: "completed", completedAt: new Date(), wakeAt: null, blockedActionId: null, updatedAt: new Date() })
        .where(eq(automationEnrollments.id, enrollmentId));
    },
    async exit(enrollmentId, reason) {
      const db = await getDb();
      await db
        .update(automationEnrollments)
        .set({ status: "exited", exitReason: reason, completedAt: new Date(), wakeAt: null, blockedActionId: null, updatedAt: new Date() })
        .where(eq(automationEnrollments.id, enrollmentId));
    },
  };
}
