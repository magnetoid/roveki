/**
 * Automation email engagement — the DB side behind the public /api/public/e
 * endpoints for tokens of kind "a" (an automation_actions row, not a
 * campaign_sends row). email_events.action_id is the link; getStepStats reads
 * it back per step. Opens/clicks are just logged (no per-action counters);
 * uniqueness is derived at read time (COUNT DISTINCT customer_key).
 *
 * Unsubscribe writes consent-off in OUR database only (the channel-scoped
 * "Unsubscribed: email" tag canContact honours) — Omnisend is never touched.
 */
import { getClient, getDb } from "@/db";
import { emailEvents } from "@/db/schema";
import { addSystemTag, listTags } from "@/lib/crm/tags";
import { EMAIL_UNSUBSCRIBED_TAG } from "@/lib/messaging/consent";
import { createNote } from "@/lib/crm/notes";
import { audit } from "@/lib/audit";

interface ActionRow {
  id: number;
  customerKey: string;
  automationId: number;
}

async function loadAction(actionId: number): Promise<ActionRow | null> {
  const { rows } = await getClient().query<{ id: number; customer_key: string; automation_id: number }>(
    "select id, customer_key, automation_id from automation_actions where id = $1",
    [actionId],
  );
  const r = rows[0];
  return r ? { id: r.id, customerKey: r.customer_key, automationId: r.automation_id } : null;
}

async function logEvent(action: ActionRow, type: "open" | "click" | "unsubscribe", url: string | null, userAgent: string | null) {
  const db = await getDb();
  await db.insert(emailEvents).values({
    actionId: action.id,
    customerKey: action.customerKey,
    type,
    url,
    userAgent: userAgent?.slice(0, 300) ?? null,
  });
}

export async function recordActionOpen(actionId: number, userAgent: string | null): Promise<void> {
  const action = await loadAction(actionId);
  if (!action) return;
  await logEvent(action, "open", null, userAgent);
}

export async function recordActionClick(actionId: number, url: string, userAgent: string | null): Promise<void> {
  const action = await loadAction(actionId);
  if (!action) return;
  await logEvent(action, "click", url.slice(0, 2000), userAgent);
}

export interface ActionUnsubscribeResult {
  customerKey: string;
  /** False when this recipient had already unsubscribed (idempotent repeat). */
  changed: boolean;
}

export async function recordActionUnsubscribe(
  actionId: number,
  userAgent: string | null,
  ip: string | null,
  via: "one_click" | "page",
): Promise<ActionUnsubscribeResult | null> {
  const action = await loadAction(actionId);
  if (!action) return null;

  const already = (await listTags(action.customerKey)).includes(EMAIL_UNSUBSCRIBED_TAG);
  // Enforceable consent tag first — the only thing canContact checks.
  await addSystemTag(action.customerKey, EMAIL_UNSUBSCRIBED_TAG);

  if (!already) {
    await logEvent(action, "unsubscribe", null, userAgent);
    await audit({
      userId: null,
      action: "consent.opt_out",
      entity: "customer",
      entityId: action.customerKey,
      detail: { channel: "email", via: `unsubscribe_${via}`, automationId: action.automationId, actionId },
      ip,
    });
    try {
      const { rows } = await getClient().query<{ id: number }>(
        "select id from users where active and role = 'admin' order by id limit 1",
      );
      const authorId = rows[0]?.id;
      if (authorId) {
        await createNote({
          authorId,
          entityType: "contact",
          entityId: action.customerKey,
          type: "note",
          body: `Unsubscribed from marketing email via the ${via === "one_click" ? "mailbox one-click" : "unsubscribe page"} link (automation #${action.automationId}).`,
          pinned: false,
          isPrivate: false,
          followUpAt: null,
        });
      }
    } catch (err) {
      console.error("[automation/engagement] unsubscribe note failed (continuing):", err);
    }
  }
  return { customerKey: action.customerKey, changed: !already };
}

export interface ActionUnsubscribeState {
  maskedEmail: string;
  alreadyUnsubscribed: boolean;
}

/** Read-only state for the /unsubscribe confirm page — NEVER writes. */
export async function actionUnsubscribeState(actionId: number): Promise<ActionUnsubscribeState | null> {
  const action = await loadAction(actionId);
  if (!action) return null;
  const tags = await listTags(action.customerKey);
  return { maskedEmail: maskEmail(action.customerKey), alreadyUnsubscribed: tags.includes(EMAIL_UNSUBSCRIBED_TAG) };
}

function maskEmail(addr: string): string {
  const at = addr.indexOf("@");
  if (at <= 0) return "your email address";
  const local = addr.slice(0, at);
  const kept = local.slice(0, Math.min(2, local.length));
  return `${kept}${"•".repeat(Math.max(2, local.length - kept.length))}@${addr.slice(at + 1)}`;
}
