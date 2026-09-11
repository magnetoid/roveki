/**
 * The saved-view counts behind the /contacts chip row.
 *
 * Every chip carries a live count, because a filter link with no number beside
 * it is a guess: you click it to find out whether it was worth clicking. That is
 * the whole point of the row — "Due to reorder 411" answers the question that
 * "Due to reorder" only poses.
 *
 * ONE aggregate pass, not five. Each of these counts is a `count(*) FILTER` over
 * the same ~110k-row `customer_metrics` scan, so asking them separately would
 * re-scan the table once per chip on every filter click. The owner count needs
 * `customer_ownership`, which is primary-keyed on customer_key — a LEFT JOIN
 * keeps it in the same single pass and cannot duplicate a row.
 *
 * Cached on the pulse TTL with the same mid-recompute shield `briefingQueues()`
 * and `riskHealth()` use: during a rebuild `customer_metrics` is transiently
 * near-empty (DELETE + INSERT, no transaction), and caching that snapshot would
 * show a book of zero for a full minute after the rebuild finished.
 */
import { getClient } from "@/db";
import { cached } from "@/lib/cache";
import { PULSE_TTL } from "@/lib/analytics/pulse";
import { isRecomputeRunning } from "@/lib/analytics/recompute";
import { LONDON_MONTH_START } from "@/lib/analytics/queries";

export interface ContactsViewCounts {
  /** The whole book, ignoring every filter. */
  total: number;
  /** reorder_status IN ('overdue','due_soon') — the reorder queue. */
  reorderDue: number;
  /** The subset of that queue already past its date. */
  reorderOverdue: number;
  /** Lifecycle At-Risk on the VIP frequency band. */
  atRiskVip: number;
  /** First paid order falls in the current London calendar month. */
  newThisMonth: number;
  /** No row in customer_ownership, or one with a null assignee. */
  unassigned: number;
  /** Historical ex-VAT spend of the reorder queue. */
  reorderStake: number;
  /** Historical ex-VAT spend of the at-risk VIPs. */
  atRiskStake: number;
}

const EMPTY: ContactsViewCounts = {
  total: 0,
  reorderDue: 0,
  reorderOverdue: 0,
  atRiskVip: 0,
  newThisMonth: 0,
  unassigned: 0,
  reorderStake: 0,
  atRiskStake: 0,
};

const num = (v: unknown): number => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : 0;
  return Number.isFinite(n) ? n : 0;
};

export async function contactsViewCounts(): Promise<ContactsViewCounts> {
  if (await isRecomputeRunning()) return contactsViewCountsUncached();
  return cached("contacts:views", PULSE_TTL, () => contactsViewCountsUncached());
}

async function contactsViewCountsUncached(): Promise<ContactsViewCounts> {
  const c = getClient();
  const { rows } = await c.query<{
    total: string;
    reorder_due: string;
    reorder_overdue: string;
    at_risk_vip: string;
    new_this_month: string;
    unassigned: string;
    reorder_stake: string;
    at_risk_stake: string;
  }>(
    `SELECT count(*)::int                                                            AS total,
            count(*) FILTER (WHERE m.reorder_status IN ('overdue','due_soon'))::int  AS reorder_due,
            count(*) FILTER (WHERE m.reorder_status = 'overdue')::int                AS reorder_overdue,
            count(*) FILTER (WHERE m.lifecycle_stage = 'At-Risk'
                             AND m.frequency_band ILIKE '%vip%')::int                AS at_risk_vip,
            count(*) FILTER (WHERE m.first_order_at >= ${LONDON_MONTH_START})::int   AS new_this_month,
            count(*) FILTER (WHERE o.assigned_user_id IS NULL)::int                  AS unassigned,
            coalesce(sum(m.total_spent)
                     FILTER (WHERE m.reorder_status IN ('overdue','due_soon')), 0)::numeric AS reorder_stake,
            coalesce(sum(m.total_spent)
                     FILTER (WHERE m.lifecycle_stage = 'At-Risk'
                             AND m.frequency_band ILIKE '%vip%'), 0)::numeric        AS at_risk_stake
       FROM customer_metrics m
       LEFT JOIN customer_ownership o ON o.customer_key = m.customer_key`,
    [],
  );
  const r = rows[0];
  if (!r) return EMPTY;
  return {
    total: num(r.total),
    reorderDue: num(r.reorder_due),
    reorderOverdue: num(r.reorder_overdue),
    atRiskVip: num(r.at_risk_vip),
    newThisMonth: num(r.new_this_month),
    unassigned: num(r.unassigned),
    reorderStake: num(r.reorder_stake),
    atRiskStake: num(r.at_risk_stake),
  };
}
