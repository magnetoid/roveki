/**
 * "My Day" dashboard (§21). Tasks are always the logged-in user's. Customer
 * widgets (due-to-reorder, at-risk VIPs) are scoped to the user's owned book for
 * reps, but show the WHOLE book for admins/managers (who oversee everyone) —
 * controlled by `seeAll`.
 */
import { getClient } from "@/db";
import { isStoreOn } from "@/lib/plugins";
import { LOCAL_TODAY_START, LOCAL_TOMORROW_START } from "./time-sql";

const NAME_EXPR =
  "COALESCE(NULLIF(TRIM(COALESCE(m.first_name,'')||' '||COALESCE(m.last_name,'')),''), m.email, m.customer_key)";

export interface DashTask {
  id: number;
  title: string;
  type: string;
  priority: string;
  dueAt: string | null;
  timing: "overdue" | "today" | "upcoming";
  customerKey: string | null;
  customerName: string | null;
}

/** The viewer's open tasks — shared by My Day and the Calendar & tasks panel.
 *
 * Ordered by urgency then by what the account is worth, NOT by due date alone.
 * Due date alone was actively misleading here: every generated task falls due
 * the day it is raised, so `due_at ASC` is really "oldest first", and with a
 * LIMIT of 30 over a backlog of thousands the rows a person saw were the
 * stalest ones in it.
 *
 * **Anything a person wrote comes first.** That is the `t.source = 'auto'` key,
 * and it sits ABOVE the urgency bucket deliberately. An earlier version relied
 * on `score DESC NULLS LAST` to do this and its comment claimed human tasks were
 * "never pushed off the list" — the exact opposite of what it did. Sorting last
 * under a LIMIT *is* being cut first: with the generated worklist capped at 25
 * and the window at 30, only five human tasks fitted, and the rest silently
 * vanished from the one screen someone checks daily.
 *
 * Ordering on nullness of `score` would not have fixed it either. Every
 * generated task is dated the day it is raised, so from the next morning all 25
 * sit in the overdue bucket; a human task due tomorrow still loses on the bucket
 * key before score is ever consulted. Origin has to outrank urgency.
 *
 * Origin also has to outrank the undated key, which is why it is FIRST rather
 * than second. `(due_at IS NULL) ASC` sends undated tasks to the BACK, so with
 * origin in second place a human task with no due date — a perfectly ordinary
 * "ring them at some point" — still sorted below all 25 generated rows and was
 * still cut. Every other key is a tie-break within one person's own tasks.
 *
 * Within each origin group: dated before undated, then overdue first — a date
 * someone chose deliberately is a promise — then the biggest account at risk. */
export async function listMyOpenTasks(userId: number, limit = 30): Promise<DashTask[]> {
  const { rows } = await getClient().query<DashTask>(
    `SELECT t.id, t.title, t.type, t.priority, t.due_at AS "dueAt",
            CASE
              WHEN t.due_at IS NOT NULL AND t.due_at < now() THEN 'overdue'
              WHEN t.due_at IS NOT NULL AND t.due_at < ${LOCAL_TOMORROW_START} THEN 'today'
              ELSE 'upcoming'
            END AS timing,
            t.customer_key AS "customerKey",
            ${NAME_EXPR} AS "customerName"
     FROM tasks t
     LEFT JOIN customer_metrics m ON m.customer_key = t.customer_key
     WHERE t.assigned_user_id = $1 AND t.status = 'open'
     ORDER BY (t.source = 'auto') ASC,
              (t.due_at IS NULL) ASC,
              CASE WHEN t.due_at < now() THEN 0
                   WHEN t.due_at < ${LOCAL_TOMORROW_START} THEN 1
                   ELSE 2 END ASC,
              t.score DESC NULLS LAST,
              t.due_at ASC
     LIMIT ${Math.max(1, Math.min(200, limit))}`,
    [userId],
  );
  return rows;
}

export interface DashCustomer {
  customerKey: string;
  name: string;
  email: string | null;
  totalSpent: string | null;
  lifecycleStage: string | null;
  reorderStatus: string | null;
  daysUntilDue: string | null;
  predictedNextOrderAt: string | null;
  rfmSegment: string | null;
  firstOrderAt: string | null;
}

export interface DashNote {
  id: number;
  type: string;
  body: string;
  createdAt: string | null;
  authorName: string | null;
  customerKey: string | null;
  customerName: string | null;
}

export interface DashOrder {
  id: number;
  number: string | null;
  status: string | null;
  total: string | null;
  date: string | null;
  customerKey: string | null;
  customerName: string | null;
}

export interface DashAbandoned {
  customerKey: string;
  name: string;
  lastEventType: string; // add_to_cart | product_view
  lastEventName: string | null; // product / event name
  lastEventAt: string | null;
}

export interface DashboardData {
  counts: {
    myCustomers: number;
    openTasks: number;
    overdueTasks: number;
    todayTasks: number;
    dueReorder: number;
    atRisk: number;
    completedToday: number;
  };
  scopeLabel: string; // "your customers" | "the book"
  tasks: DashTask[];
  dueReorder: DashCustomer[];
  atRiskVips: DashCustomer[];
  unassigned: DashCustomer[];
  recentNotes: DashNote[];
  recentOrders: DashOrder[];
  newCustomers: DashCustomer[];
  abandoned: DashAbandoned[];
}

const CUSTOMER_COLS = `
  m.customer_key AS "customerKey", ${NAME_EXPR} AS name, m.email,
  m.total_spent AS "totalSpent", m.lifecycle_stage AS "lifecycleStage",
  m.reorder_status AS "reorderStatus", m.days_until_due AS "daysUntilDue",
  m.predicted_next_order_at AS "predictedNextOrderAt", m.rfm_segment AS "rfmSegment",
  m.first_order_at AS "firstOrderAt"`;

const VIP_WHERE =
  "m.lifecycle_stage IN ('At-Risk','Lapsed','Churned') AND (m.frequency_band = 'frequent_vip' OR m.rfm_segment IN ('Champions','Can''t Lose Them','Loyal Customers'))";

/**
 * Rank by spend, in a form the database can answer from an index.
 *
 * `total_spent` is NOT NULL DEFAULT 0, so `NULLS LAST` sorts nothing here — but
 * Postgres does not know to ignore it. It matches a sort against an index by the
 * index's DECLARED ordering, and the ascending btree on the column read backwards
 * yields DESC NULLS FIRST, which does not satisfy NULLS LAST. So the no-op forced
 * a full sort of the customer base on every My Day load. Plain DESC is served
 * straight from that index.
 *
 * Only safe where customer_metrics is the DRIVING table. Read through the
 * nullable side of an outer join the column really can be null and NULLS LAST
 * becomes load-bearing — see the comment at crm/companies.ts, and the test that
 * pins both halves of this rule.
 *
 * customer_key breaks ties, which are the norm rather than the exception: every
 * contact who has never ordered sits at exactly 0.00. Without it these LIMITed
 * lists have no defined order among equals, so changing the plan would quietly
 * change WHICH ten unassigned customers you see. Postgres answers this with an
 * Incremental Sort on top of the index scan, so the tiebreak costs almost
 * nothing and the index is still doing the work.
 */
const BY_SPEND = "ORDER BY m.total_spent DESC, m.customer_key";

export async function getDashboard(userId: number, seeAll = false): Promise<DashboardData> {
  const client = getClient();
  // Read once per call. With no online store the reorder queue, VIP lists, new
  // customers, latest orders and browsed-no-order lists are store figures: not
  // queried, so neither the page nor "Plan my day" ever sees them.
  const storeOn = await isStoreOn();
  const none = <T,>() => Promise.resolve({ rows: [] as T[] });
  // Owned-book scoping for reps; whole book for admins/managers.
  const ownJoin = seeAll ? "" : "JOIN customer_ownership o ON o.customer_key = m.customer_key AND o.assigned_user_id = $1";
  const ownParams = seeAll ? [] : [userId];

  const [
    { rows: countRows },
    { rows: tasks },
    { rows: dueReorder },
    { rows: atRiskVips },
    { rows: unassigned },
    { rows: recentNotes },
    { rows: recentOrders },
    { rows: newCustomers },
    { rows: abandoned },
  ] = await Promise.all([
    client.query<{
      my_customers: string;
      open_tasks: string;
      overdue_tasks: string;
      today_tasks: string;
      due_reorder: string;
      at_risk: string;
      completed_today: string;
    }>(
      `SELECT
         (SELECT count(*) FROM customer_ownership WHERE assigned_user_id = $1) AS my_customers,
         (SELECT count(*) FROM tasks WHERE assigned_user_id = $1 AND status = 'open') AS open_tasks,
         (SELECT count(*) FROM tasks WHERE assigned_user_id = $1 AND status = 'open' AND due_at < now()) AS overdue_tasks,
         (SELECT count(*) FROM tasks WHERE assigned_user_id = $1 AND status = 'open' AND due_at >= now() AND due_at < ${LOCAL_TOMORROW_START}) AS today_tasks,
         (SELECT count(*) FROM tasks WHERE assigned_user_id = $1 AND status = 'completed' AND completed_at >= ${LOCAL_TODAY_START}) AS completed_today,
         ${storeOn ? `(SELECT count(*) FROM customer_metrics m ${ownJoin ? ownJoin : "" }
           WHERE m.reorder_status IN ('overdue','due_soon'))` : "0"} AS due_reorder,
         ${storeOn ? `(SELECT count(*) FROM customer_metrics m ${ownJoin ? ownJoin : "" }
           WHERE ${VIP_WHERE})` : "0"} AS at_risk`,
      [userId],
    ),
    listMyOpenTasks(userId, 30).then((rows) => ({ rows })),
    storeOn ? client.query<DashCustomer>(
      `SELECT ${CUSTOMER_COLS}
       FROM customer_metrics m
       ${ownJoin}
       WHERE m.reorder_status IN ('overdue','due_soon')
       ORDER BY CASE m.reorder_status WHEN 'overdue' THEN 0 ELSE 1 END, m.days_until_due ASC NULLS LAST
       LIMIT 15`,
      ownParams,
    ) : none<DashCustomer>(),
    storeOn ? client.query<DashCustomer>(
      `SELECT ${CUSTOMER_COLS}
       FROM customer_metrics m
       ${ownJoin}
       WHERE ${VIP_WHERE}
       ${BY_SPEND}
       LIMIT 15`,
      ownParams,
    ) : none<DashCustomer>(),
    storeOn ? client.query<DashCustomer>(
      `SELECT ${CUSTOMER_COLS}
       FROM customer_metrics m
       LEFT JOIN customer_ownership o ON o.customer_key = m.customer_key
       WHERE o.assigned_user_id IS NULL
       ${BY_SPEND}
       LIMIT 10`,
      [],
    ) : none<DashCustomer>(),
    client.query<DashNote>(
      `SELECT n.id, n.type, n.body, n.created_at AS "createdAt", u.name AS "authorName",
              n.customer_key AS "customerKey", ${NAME_EXPR} AS "customerName"
       FROM notes n
       LEFT JOIN users u ON u.id = n.author_id
       LEFT JOIN customer_metrics m ON m.customer_key = n.customer_key
       WHERE n.is_private = false
       ORDER BY n.created_at DESC
       LIMIT 8`,
      [],
    ),
    storeOn ? client.query<DashOrder>(
      `SELECT o.id, o.number, o.status, o.total, o.date_created AS "date",
              o.email_normalized AS "customerKey", ${NAME_EXPR} AS "customerName"
       FROM woo_orders o
       LEFT JOIN customer_metrics m ON m.customer_key = o.email_normalized
       ORDER BY o.date_created DESC NULLS LAST
       LIMIT 8`,
      [],
    ) : none<DashOrder>(),
    storeOn ? client.query<DashCustomer>(
      `SELECT ${CUSTOMER_COLS}
       FROM customer_metrics m
       WHERE m.first_order_at > now() - interval '14 days'
       ORDER BY m.first_order_at DESC NULLS LAST
       LIMIT 8`,
      [],
    ) : none<DashCustomer>(),
    storeOn ? client.query<DashAbandoned>(
      `SELECT m.customer_key AS "customerKey", ${NAME_EXPR} AS name,
              te.type AS "lastEventType", te.name AS "lastEventName",
              te.created_at AS "lastEventAt"
       FROM customer_metrics m
       ${ownJoin}
       JOIN LATERAL (
         SELECT e.type, e.name, e.created_at
           FROM tracking_events e
          WHERE e.customer_key = m.customer_key
            AND e.type IN ('product_view','add_to_cart')
            AND e.created_at > now() - interval '14 days'
          ORDER BY e.created_at DESC
          LIMIT 1
       ) te ON true
       WHERE NOT EXISTS (
         SELECT 1 FROM tracking_events c
          WHERE c.customer_key = m.customer_key
            AND c.type = 'checkout'
            AND c.created_at >= te.created_at
       )
       AND NOT EXISTS (
         SELECT 1 FROM woo_orders o
          WHERE o.email_normalized = m.customer_key
            AND o.date_created >= te.created_at
       )
       ORDER BY te.created_at DESC
       LIMIT 12`,
      ownParams,
    ) : none<DashAbandoned>(),
  ]);

  const c = countRows[0];
  return {
    counts: {
      myCustomers: Number(c?.my_customers ?? 0),
      openTasks: Number(c?.open_tasks ?? 0),
      overdueTasks: Number(c?.overdue_tasks ?? 0),
      todayTasks: Number(c?.today_tasks ?? 0),
      dueReorder: Number(c?.due_reorder ?? 0),
      atRisk: Number(c?.at_risk ?? 0),
      completedToday: Number(c?.completed_today ?? 0),
    },
    scopeLabel: seeAll ? "the book" : "your customers",
    tasks,
    dueReorder,
    atRiskVips,
    unassigned,
    recentNotes,
    recentOrders,
    newCustomers,
    abandoned,
  };
}
