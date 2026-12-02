/**
 * The My Day worklist — one ranked list across reorders, deals, tasks and
 * replies, ordered by the money that moves if you act.
 *
 * Replaces the old dashboard's five separate widgets. Those made a rep compare
 * queues in their head: is an overdue task worth more than a stalled quote?
 * The list answers that once, in one order, and shows the figure behind each
 * position so the answer can be checked rather than trusted.
 *
 * Four sources, four valuations, all real figures already in the database:
 *   · deal    — `deals.value`, the estimated opportunity, ex-VAT
 *   · reorder — the customer's `customer_metrics.aov`, their typical basket
 *   · reply   — the sender's aov, or NOTHING when the sender is unrecognised
 *   · task    — `tasks.score` (money at risk: predicted value x churn risk),
 *               falling back to the linked customer's aov
 *
 * Nothing here estimates. A row with no defensible figure carries null and
 * sorts below the valued ones rather than being given a placeholder — see
 * worklist-rank.ts, which owns the ordering and the arithmetic.
 *
 * Reorders collapse to ONE row. Six overdue clinics are one decision and one
 * action ("draft all six nudges"), so six rows would push everything else off
 * the screen to say a single thing six times.
 */
import { getClient } from "@/db";
import { rankWork, type WorkRow, type WorkKind } from "./worklist-rank";
import { isStoreOn } from "@/lib/plugins";
import { appCurrency, appLocale, formatCurrency } from "@/lib/format";

/** How long a deal sits untouched before it counts as stalled and earns a row.
 *  Short enough to catch a quote going cold, long enough that a deal worked
 *  yesterday is not nagged about today. */
const DEAL_STALE_DAYS = 7;

/** Rows fetched per source before ranking. The page shows the top handful and
 *  says how many it is holding back, so this only has to be comfortably more
 *  than anyone will work through in a day. */
const PER_SOURCE_LIMIT = 25;

export interface WorklistRow extends WorkRow {
  /** The sentence under the title — who, how much, and why it is here. */
  detail: string;
  /** Badge beside the title, e.g. "overdue 2d", "reply · 1 h", "VIP". */
  badge: string | null;
  customerKey: string | null;
  customerName: string | null;
  /** Where the primary action goes. */
  href: string;
  /** What the primary action is called on this kind of row. */
  actionLabel: string;
}

export interface Worklist {
  rows: WorklistRow[];
  /** Open rows beyond what the page renders — counted, not fetched twice. */
  heldBack: number;
  counts: { overdue: number; replies: number; reorders: number; doneToday: number };
  /** Oldest waiting reply, in hours. Null when nothing is waiting. */
  oldestReplyHours: number | null;
  /** Typical basket total across the overdue reorder queue, in pence. */
  reorderPence: number;
}

const asPence = (v: string | number | null): number | null => {
  if (v == null) return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};

const hoursSince = (iso: string | null): number => {
  if (!iso) return 0;
  const ms = Date.now() - new Date(iso).getTime();
  return ms > 0 ? ms / 3_600_000 : 0;
};

/** "2d", "4 h", "just now" — the wait, at the resolution a person cares about. */
function waited(hours: number): string {
  if (hours < 1) return "just now";
  if (hours < 24) return `${Math.floor(hours)} h`;
  return `${Math.floor(hours / 24)}d`;
}

export async function getWorklist(userId: number, seeAll = false, currency: string = appCurrency()): Promise<Worklist> {
  const client = getClient();
  // The reorder queue is a store figure (typical baskets, order cadence): with
  // no online store it is not queried, not ranked and not counted. Replies and
  // tasks stay, but without the basket or money-at-risk value behind them.
  const storeOn = await isStoreOn();
  // Reps see their own book; admins and managers oversee everyone. Same rule the
  // old dashboard used, kept so the two pages never disagree about whose work
  // this is.
  const bookJoin = seeAll
    ? ""
    : "JOIN customer_ownership o ON o.customer_key = m.customer_key AND o.assigned_user_id = $1";

  const [{ rows: dealRows }, { rows: replyRows }, { rows: reorderRows }, { rows: taskRows }, { rows: doneRows }] =
    await Promise.all([
      // --- stalled deals -----------------------------------------------------
      client.query<{ id: number; title: string; value: string | null; stage: string; updated_at: string | null; customer_key: string | null; name: string | null }>(
        `SELECT d.id, d.title, d.value, d.stage, d.updated_at, d.customer_key,
                COALESCE(NULLIF(TRIM(COALESCE(c.first_name,'')||' '||COALESCE(c.last_name,'')),''), d.company_name, c.email) AS name
           FROM deals d
           LEFT JOIN customer_metrics c ON c.customer_key = d.customer_key
          WHERE d.stage NOT IN ('converted','lost')
            AND (d.owner_id = $1 OR d.owner_id IS NULL OR $2)
            AND d.updated_at < now() - ($3 || ' days')::interval
          ORDER BY d.value DESC NULLS LAST, d.updated_at ASC, d.id
          LIMIT ${PER_SOURCE_LIMIT}`,
        [userId, seeAll, String(DEAL_STALE_DAYS)],
      ),

      // --- replies waiting ---------------------------------------------------
      // Unread = the latest inbound message on a thread is newer than this
      // user's read watermark, or they have never opened it. DISTINCT ON keeps
      // one row per conversation: a customer who sent four messages is one reply
      // to write, not four.
      client.query<{ customer_key: string | null; channel: string; body: string; created_at: string | null; from_addr: string | null; name: string | null; aov: string | null }>(
        `SELECT DISTINCT ON (COALESCE(msg.customer_key, msg.from_addr))
                msg.customer_key, msg.channel, msg.body, msg.created_at, msg.from_addr,
                COALESCE(NULLIF(TRIM(COALESCE(m.first_name,'')||' '||COALESCE(m.last_name,'')),''), m.email, msg.from_addr) AS name,
                m.aov
           FROM messages msg
           LEFT JOIN customer_metrics m ON m.customer_key = msg.customer_key
           LEFT JOIN conversation_reads r
             ON r.user_id = $1 AND r.kind = 'customer' AND r.ref_key = msg.customer_key
          WHERE msg.direction = 'in'
            AND msg.created_at > now() - interval '14 days'
            AND (r.last_read_at IS NULL OR msg.created_at > r.last_read_at)
          ORDER BY COALESCE(msg.customer_key, msg.from_addr), msg.created_at DESC
          LIMIT ${PER_SOURCE_LIMIT}`,
        [userId],
      ),

      // --- the overdue reorder queue, as one row ------------------------------
      storeOn ? client.query<{ n: string; pence: string | null; names: string[] | null }>(
        `SELECT count(*)::text AS n,
                (COALESCE(sum(m.aov), 0) * 100)::bigint::text AS pence,
                (array_agg(
                   COALESCE(NULLIF(TRIM(COALESCE(m.first_name,'')||' '||COALESCE(m.last_name,'')),''), m.email, m.customer_key)
                   ORDER BY m.days_until_due ASC NULLS LAST
                 ))[1:3] AS names
           FROM customer_metrics m
           ${bookJoin}
          WHERE m.reorder_status = 'overdue'`,
        seeAll ? [] : [userId],
      ) : Promise.resolve({ rows: [] as { n: string; pence: string | null; names: string[] | null }[] }),

      // --- my open tasks ------------------------------------------------------
      client.query<{ id: number; title: string; score: string | null; due_at: string | null; customer_key: string | null; name: string | null; aov: string | null }>(
        `SELECT t.id, t.title, t.score, t.due_at, t.customer_key,
                COALESCE(NULLIF(TRIM(COALESCE(m.first_name,'')||' '||COALESCE(m.last_name,'')),''), m.email, m.customer_key) AS name,
                m.aov
           FROM tasks t
           LEFT JOIN customer_metrics m ON m.customer_key = t.customer_key
          WHERE t.status = 'open' AND t.assigned_user_id = $1
          ORDER BY t.score DESC NULLS LAST, t.due_at ASC NULLS LAST, t.id
          LIMIT ${PER_SOURCE_LIMIT}`,
        [userId],
      ),

      // --- cleared today, kept on screen as progress --------------------------
      client.query<{ id: number; title: string; completed_at: string | null; customer_key: string | null }>(
        `SELECT t.id, t.title, t.completed_at, t.customer_key
           FROM tasks t
          WHERE t.status = 'done' AND t.assigned_user_id = $1
            AND t.completed_at >= date_trunc('day', now())
          ORDER BY t.completed_at DESC
          LIMIT 10`,
        [userId],
      ),
    ]);

  const rows: WorklistRow[] = [];

  for (const d of dealRows) {
    const days = Math.floor(hoursSince(d.updated_at) / 24);
    rows.push({
      key: `deal:${d.id}`,
      kind: "deal",
      title: d.title,
      valuePence: asPence(d.value),
      overdueDays: Math.max(0, days - DEAL_STALE_DAYS),
      badge: days > 0 ? `stalled ${days}d` : "deal",
      detail: `${d.name ?? "No contact"} · no movement in ${days} days at “${d.stage.replace(/_/g, " ")}”.`,
      customerKey: d.customer_key,
      customerName: d.name,
      href: `/deals/${d.id}`,
      actionLabel: "Open deal",
    });
  }

  for (const r of replyRows) {
    const hrs = hoursSince(r.created_at);
    const known = Boolean(r.customer_key);
    rows.push({
      key: `reply:${r.customer_key ?? r.from_addr ?? "unknown"}`,
      kind: "reply",
      title: known ? `Reply to ${r.name ?? "this customer"}` : "Reply to a new enquiry",
      // An unrecognised sender has no basket history. Null, not zero — see the
      // module comment. The basket is a store figure, so it goes with the store.
      valuePence: known && storeOn ? asPence(r.aov) : null,
      overdueDays: Math.floor(hrs / 24),
      badge: `reply · ${waited(hrs)}`,
      detail: `${r.channel} · ${r.body.replace(/\s+/g, " ").slice(0, 120)}${r.body.length > 120 ? "…" : ""}`,
      customerKey: r.customer_key,
      customerName: r.name,
      href: r.customer_key ? `/inbox?customer=${encodeURIComponent(r.customer_key)}` : "/inbox",
      actionLabel: known ? "Open thread" : "Claim & reply",
    });
  }

  const ro = reorderRows[0];
  const reorderCount = Number(ro?.n ?? 0);
  const reorderPence = Number(ro?.pence ?? 0);
  if (reorderCount > 0) {
    const names = (ro?.names ?? []).filter(Boolean);
    rows.push({
      key: "reorder:queue",
      kind: "reorder",
      title: `${reorderCount} ${reorderCount === 1 ? "account is" : "accounts are"} past their reorder cycle`,
      valuePence: reorderPence || null,
      overdueDays: 1,
      badge: "reorders",
      detail:
        names.length > 0
          ? `${names.join(", ")}${reorderCount > names.length ? ` and ${reorderCount - names.length} more` : ""} · typical baskets total ${formatCurrency(reorderPence / 100, currency, 0)}.`
          : "Predicted from each account's own order cadence.",
      customerKey: null,
      customerName: null,
      href: "/contacts?reorder=overdue",
      actionLabel: "Open the queue",
    });
  }

  let overdue = 0;
  for (const t of taskRows) {
    const overdueDays = t.due_at ? Math.floor(hoursSince(t.due_at) / 24) : 0;
    if (t.due_at && new Date(t.due_at).getTime() < Date.now()) overdue += 1;
    rows.push({
      key: `task:${t.id}`,
      kind: "task",
      title: t.title,
      // tasks.score is money at risk and is the better figure where the
      // reconciler has set one; the linked customer's basket is the fallback.
      // Both are store figures (predicted value × churn risk, typical basket).
      valuePence: storeOn ? (asPence(t.score) ?? asPence(t.aov)) : null,
      overdueDays,
      badge: overdueDays > 0 ? `overdue ${overdueDays}d` : "task",
      detail: t.name ? `${t.name} · ${t.customer_key ? "linked account" : "no account"}.` : "No account linked.",
      customerKey: t.customer_key,
      customerName: t.name,
      href: t.customer_key ? `/contacts/${encodeURIComponent(t.customer_key)}` : "/calendar",
      actionLabel: "Open",
    });
  }

  for (const d of doneRows) {
    rows.push({
      key: `task:${d.id}`,
      kind: "task",
      title: d.title,
      valuePence: null,
      overdueDays: 0,
      done: true,
      badge: null,
      detail: `Done ${d.completed_at ? new Date(d.completed_at).toLocaleTimeString(appLocale(), { hour: "2-digit", minute: "2-digit" }) : "today"}.`,
      customerKey: d.customer_key,
      customerName: null,
      href: "/calendar",
      actionLabel: "View",
    });
  }

  const ranked = rankWork(rows) as WorklistRow[];
  const oldest = replyRows.reduce<number | null>((max, r) => {
    const h = hoursSince(r.created_at);
    return max == null || h > max ? h : max;
  }, null);

  return {
    rows: ranked,
    heldBack: 0,
    counts: {
      overdue,
      replies: replyRows.length,
      reorders: reorderCount,
      doneToday: doneRows.length,
    },
    oldestReplyHours: oldest,
    reorderPence,
  };
}

export type { WorkKind };
