/** Unified action history (Customer 360, Rec 2): one normalized, filterable
 * event stream merged from orders, notes, tasks, deals, outbound/inbound
 * messages, web-push sends and important website events. Pure builder +
 * a small push-log query; the profile page already loads the other sources. */
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { pushLog } from "@/db/schema";
import { formatCurrency, formatDate } from "@/lib/format";
import { channelLabel } from "@/lib/channels";
import { htmlToText } from "@/lib/html";
import { noteTypeLabel, taskTypeLabel, complaintCategoryLabel, callOutcomeLabel } from "@/lib/crm/constants";
import type { ProfileOrder } from "@/lib/crm/customer-profile";
import type { NoteView, TaskView, MessageView } from "@/lib/crm/activity";
import type { DealView } from "@/lib/crm/deals";
import type { CustomerEvent } from "@/lib/crm/tracking";
import type { ComplaintView } from "@/lib/crm/complaints";

export type ActionKind =
  | "order"
  | "issue"
  | "complaint"
  | "note"
  | "task"
  | "task_done"
  | "meeting"
  | "sample"
  | "message"
  | "message_in"
  | "deal"
  | "web"
  | "push";

/** A normalized, serializable timeline event (ts is an ISO string for the client). */
export interface ActionEvent {
  id: string;
  ts: string;
  kind: ActionKind;
  title: string;
  detail: string | null;
  actor: string | null;
}

export interface PushSend {
  id: number;
  title: string;
  body: string | null;
  sent: number;
  failed: number;
  createdAt: Date | null;
}

/** Web-push sends targeted at this specific customer (target = "customer:<key>"). */
export async function listPushSends(customerKey: string): Promise<PushSend[]> {
  const db = await getDb();
  return db
    .select({
      id: pushLog.id,
      title: pushLog.title,
      body: pushLog.body,
      sent: pushLog.sent,
      failed: pushLog.failed,
      createdAt: pushLog.createdAt,
    })
    .from(pushLog)
    .where(eq(pushLog.target, `customer:${customerKey}`))
    .orderBy(desc(pushLog.createdAt));
}

// Canonical labels live in @/lib/channels; "Live chat" reads better than "Chat"
// in this feed's sentences, so keep that one variant local.
const feedChannelLabel = (c: string) => (c === "chat" ? "Live chat" : channelLabel(c));

const WEB_LABEL: Record<string, string> = {
  product_view: "Viewed product",
  add_to_cart: "Added to cart",
  checkout: "Started checkout",
  purchase: "Purchased",
  identify: "Identified on site",
  form_submit: "Submitted a form",
  popup_shown: "Saw a popup",
  popup_click: "Clicked a popup",
  popup_submit: "Submitted a popup",
};
// Noisy, low-signal web events we keep OUT of the unified history.
const WEB_NOISE = new Set(["pageview", "scroll", "click", "time_on_page"]);

function iso(value: string | Date | null): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Merge every source into one normalized, newest-first event list. Pure. */
export function buildActionHistory(d: {
  orders: ProfileOrder[];
  notes: NoteView[];
  tasks: TaskView[];
  messages: MessageView[];
  deals: DealView[];
  webEvents: CustomerEvent[];
  pushSends: PushSend[];
  complaints?: ComplaintView[];
  currency: string;
}): ActionEvent[] {
  const ev: ActionEvent[] = [];

  for (const m of d.messages) {
    const ts = iso(m.createdAt);
    if (!ts) continue;
    const inbound = m.direction === "in";
    // A logged/dialled call carries a structured outcome — headline it and show
    // only the note as the detail (body is "Call — <outcome>: <note>").
    if (m.channel === "call" && m.outcome) {
      const noteIdx = m.body.indexOf(": ");
      ev.push({
        id: `msg-${m.id}`,
        ts,
        kind: inbound ? "message_in" : "message",
        title: `Call — ${callOutcomeLabel(m.outcome)}`,
        detail: noteIdx >= 0 ? htmlToText(m.body.slice(noteIdx + 2)) : null,
        actor: m.userName,
      });
      continue;
    }
    const ch = feedChannelLabel(m.channel);
    ev.push({
      id: `msg-${m.id}`,
      ts,
      kind: inbound ? "message_in" : "message",
      title: inbound ? `${ch} received` : `${ch} sent${m.status === "failed" ? " (failed)" : ""}`,
      detail: m.subject ? `${m.subject}: ${htmlToText(m.body)}` : htmlToText(m.body),
      actor: inbound ? null : m.userName,
    });
  }

  for (const o of d.orders) {
    const ts = iso(o.dateCreated);
    if (!ts) continue;
    const refunded = (Number(o.refundedTotal) || 0) > 0;
    // Refunded / cancelled / failed orders surface as "issue" events (§6/§15).
    const isIssue = o.status === "refunded" || o.status === "cancelled" || o.status === "failed" || refunded;
    if (isIssue) {
      ev.push({
        id: `order-${o.id}`,
        ts,
        kind: "issue",
        title: `Order #${o.number ?? o.id} — ${o.status ?? "issue"}`,
        detail: refunded
          ? `Refunded ${formatCurrency(o.refundedTotal, d.currency)}`
          : `${o.status ?? "issue"} · ${formatCurrency(o.totalExVat, d.currency)} ex-VAT`,
        actor: null,
      });
    } else {
      ev.push({
        id: `order-${o.id}`,
        ts,
        kind: "order",
        title: `Order #${o.number ?? o.id}`,
        detail: `${o.status ?? "—"} · ${formatCurrency(o.totalExVat, d.currency)} ex-VAT`,
        actor: null,
      });
    }
  }

  for (const c of d.complaints ?? []) {
    const ts = iso(c.createdAt);
    if (!ts) continue;
    const order = c.orderId ? ` · order #${c.orderId}` : "";
    ev.push({
      id: `complaint-${c.id}`,
      ts,
      kind: "complaint",
      title: `Complaint (${c.severity}): ${complaintCategoryLabel(c.category)}`,
      detail: `${c.body}${order}`,
      actor: c.createdByName,
    });
  }

  for (const n of d.notes) {
    const ts = iso(n.createdAt);
    if (!ts) continue;
    const text = htmlToText(n.body);
    // Surface the note's follow-up date as the "next action" on the event (§6).
    const followUp = n.followUpAt ? `Follow up ${formatDate(n.followUpAt)}` : null;
    ev.push({
      id: `note-${n.id}`,
      ts,
      kind: "note",
      title: `${noteTypeLabel(n.type)} note`,
      detail: [text, followUp].filter(Boolean).join(" · ") || null,
      actor: n.authorName,
    });
  }

  for (const t of d.tasks) {
    const created = iso(t.createdAt);
    if (created) {
      // Meetings and samples surface as their own event kinds (§6).
      const kind: ActionKind = t.type === "meeting" ? "meeting" : t.type === "sample" ? "sample" : "task";
      const prefix = kind === "meeting" ? "Meeting" : kind === "sample" ? "Sample" : "Task";
      ev.push({
        id: `task-${t.id}`,
        ts: created,
        kind,
        title: `${prefix}: ${t.title}`,
        detail: taskTypeLabel(t.type),
        actor: t.assigneeName,
      });
    }
    const done = iso(t.completedAt);
    if (done) {
      ev.push({ id: `task-done-${t.id}`, ts: done, kind: "task_done", title: `Completed: ${t.title}`, detail: null, actor: t.assigneeName });
    }
  }

  for (const deal of d.deals) {
    const ts = iso(deal.createdAt);
    if (!ts) continue;
    const value = deal.value ? formatCurrency(deal.value, d.currency) : null;
    ev.push({
      id: `deal-${deal.id}`,
      ts,
      kind: "deal",
      title: `Deal: ${deal.title}`,
      detail: [deal.stage?.replace(/_/g, " "), value].filter(Boolean).join(" · ") || null,
      actor: deal.ownerName,
    });
  }

  for (const p of d.pushSends) {
    const ts = iso(p.createdAt);
    if (!ts) continue;
    ev.push({
      id: `push-${p.id}`,
      ts,
      kind: "push",
      title: `Push sent${p.failed > 0 && p.sent === 0 ? " (failed)" : ""}`,
      detail: p.body ? `${p.title}: ${p.body}` : p.title,
      actor: null,
    });
  }

  for (const w of d.webEvents) {
    const ts = iso(w.createdAt);
    if (!ts || WEB_NOISE.has(w.type)) continue;
    ev.push({
      id: `web-${w.type}-${ts}`,
      ts,
      kind: "web",
      title: WEB_LABEL[w.type] ?? w.type.replace(/_/g, " "),
      detail: w.name || w.path || null,
      actor: null,
    });
  }

  ev.sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0));
  return ev;
}

/** Distinct actor names present in the stream (for the filter dropdown). */
export function actorsOf(events: ActionEvent[]): string[] {
  return [...new Set(events.map((e) => e.actor).filter((a): a is string => Boolean(a)))].sort();
}
