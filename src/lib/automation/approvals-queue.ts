/**
 * The approvals screen's queue read — the pending drafts plus the context a
 * person needs to decide on each one.
 *
 * TWO queries, never N+1. The first is listPendingActions() (the queue itself,
 * shared with the builder's Approvals panel); the second resolves review context
 * for the DISTINCT customers in that queue in one pass. A per-card lookup would
 * turn a twenty-draft morning into sixty round trips, and the obvious per-card
 * call — canContact() — is worse than slow: it fires a live Omnisend GET
 * whenever the mirrored consent row is stale, so rendering this page would fan
 * out into N network calls to a third party. We read the LOCAL mirrors instead
 * (customer_tags + omnisend_contacts) and accept that the answer is a
 * prediction; approveAction() re-checks consent for real at send time, which is
 * the check that actually governs whether a message leaves.
 *
 * Read-only by construction: every table here is SELECTed. Nothing on this
 * screen may "fix" a flagged row by writing a tag or a segment — that path is
 * gated by isOmnisendWriteEnabled() and off by default (ADR 0008/0021).
 */
import { getClient } from "@/db";
import { storeCurrency } from "@/lib/analytics/queries";
import { getProjectPreferences } from "@/lib/crm/project-preferences";
import { DO_NOT_CONTACT_TAG, EMAIL_UNSUBSCRIBED_TAG } from "@/lib/messaging/consent";
import { formatCurrency, formatRelative } from "@/lib/format";
import { listPendingActions, type PendingActionView } from "@/lib/automation/store";
import type { BlockReason, QueueTotals } from "@/lib/automation/approvals-copy";

/** What the card adds on top of the draft itself. Optional on the row because
 *  the builder's Approvals panel mounts the same component without it — there
 *  the flow, not the contact, is what the surrounding page is about. */
export interface ReviewContext {
  block: BlockReason;
  /** Whole days since the draft was written. Measured here, on the server, so
   *  the client panel never reads the clock during render. */
  waitedDays: number;
  paidOrders: number;
  /** Pre-formatted in the store's currency — only the server knows it. */
  spend: string;
  /** Pre-formatted relative time, or null when they have never ordered. */
  lastOrder: string | null;
}

export type ApprovalRow = PendingActionView & Partial<ReviewContext>;

export interface ApprovalsQueue {
  rows: ApprovalRow[];
  totals: QueueTotals;
  /** Timestamp of the oldest draft, for the eyebrow. Null when the queue is empty. */
  oldestCreatedAt: string | null;
}

interface ContextRow {
  customerKey: string;
  paidOrders: number;
  totalSpent: number;
  lastOrderAt: string | null;
  doNotContact: boolean;
  emailOptOut: boolean;
  omnisendOptOut: boolean;
  recentSends: number;
}

const DAY_MS = 86_400_000;

export async function getApprovalsQueue(): Promise<ApprovalsQueue> {
  const [pending, prefs, currency] = await Promise.all([
    listPendingActions(),
    getProjectPreferences(),
    storeCurrency(),
  ]);
  const cap = prefs.frequencyCap;

  if (pending.length === 0) {
    return {
      rows: [],
      totals: { waiting: 0, flows: 0, doNotContact: 0, unsubscribed: 0, capped: 0, oldestDays: null, cap },
      oldestCreatedAt: null,
    };
  }

  const keys = [...new Set(pending.map((a) => a.customerKey))];

  // The cap counter is a correlated count over every sent action for a customer.
  // When the cap is off it can only ever produce a flag nothing acts on, so it
  // is not asked for at all rather than computed and discarded.
  const capCount = cap.enabled
    ? `(select count(*)::int from automation_actions s
          where s.customer_key = k.key and s.kind = 'send' and s.status = 'sent'
            and s.sent_at >= now() - make_interval(days => $4::int))`
    : "0";

  const { rows: context } = await getClient().query<ContextRow>(
    `select k.key as "customerKey",
            coalesce(cm.paid_orders_count, 0)::int as "paidOrders",
            coalesce(cm.total_spent, 0)::float8 as "totalSpent",
            cm.last_order_at as "lastOrderAt",
            exists (select 1 from customer_tags t where t.customer_key = k.key and t.tag = $2) as "doNotContact",
            exists (select 1 from customer_tags t where t.customer_key = k.key and t.tag = $3) as "emailOptOut",
            coalesce(oc.email_status = 'unsubscribed' or oc.status = 'unsubscribed', false) as "omnisendOptOut",
            ${capCount} as "recentSends"
       from unnest($1::text[]) as k(key)
       left join customer_metrics cm on cm.customer_key = k.key
       left join omnisend_contacts oc on oc.customer_key = k.key`,
    cap.enabled
      ? [keys, DO_NOT_CONTACT_TAG, EMAIL_UNSUBSCRIBED_TAG, cap.periodDays]
      : [keys, DO_NOT_CONTACT_TAG, EMAIL_UNSUBSCRIBED_TAG],
  );
  const byKey = new Map(context.map((c) => [c.customerKey, c]));

  const now = Date.now();
  const rows: ApprovalRow[] = pending.map((a) => {
    const c = byKey.get(a.customerKey);
    const created = a.createdAt ? new Date(a.createdAt).getTime() : now;
    return {
      ...a,
      // Same precedence, and the same order, as canContact(): the global
      // "Do not contact" kill-switch first, then the email-only opt-outs (our
      // own unsubscribe tag before the Omnisend mirror), then the cap. A flow
      // marked capExempt never shows a cap flag, because it would never hit one.
      block: !c
        ? null
        : c.doNotContact
          ? "do_not_contact"
          : a.channel === "email" && (c.emailOptOut || c.omnisendOptOut)
            ? "unsubscribed"
            : cap.enabled && !a.capExempt && c.recentSends >= cap.maxSends
              ? "over_cap"
              : null,
      waitedDays: Math.max(0, Math.floor((now - created) / DAY_MS)),
      paidOrders: c?.paidOrders ?? 0,
      spend: formatCurrency(c?.totalSpent ?? 0, currency),
      lastOrder: c?.lastOrderAt ? formatRelative(c.lastOrderAt) : null,
    };
  });

  const oldest = rows[0] ?? null; // created_at asc — the queue's own order
  return {
    rows,
    oldestCreatedAt: oldest?.createdAt ?? null,
    totals: {
      waiting: rows.length,
      flows: new Set(rows.map((r) => r.automationId)).size,
      doNotContact: rows.filter((r) => r.block === "do_not_contact").length,
      unsubscribed: rows.filter((r) => r.block === "unsubscribed").length,
      capped: rows.filter((r) => r.block === "over_cap").length,
      oldestDays: oldest?.waitedDays ?? null,
      cap,
    },
  };
}
