/** Reading customers. All of it is the derived `customer_metrics` model the
 * rest of the app reads — Janus sees the same figures the screens show. */
import { z } from "zod";
import { getClient } from "@/db";
import { escapeLike } from "@/lib/crm/contact-search";
import { listTags } from "@/lib/crm/tags";
import { customerKey } from "./shapes";
import { defineTool, ToolRefusal } from "./types";

const like = (s: string) => `%${escapeLike(s.toLowerCase())}%`;
const clamp = (n: number | undefined, fallback: number, max: number) => Math.min(Math.max(Math.floor(n ?? fallback), 1), max);

/** A customer key is their normalised email. Refuse rather than write a note or
 * a task against a key that names nobody — the staff door did not check, and a
 * model that mistypes a key would otherwise file work under a ghost. */
export async function requireCustomer(customerKey: string): Promise<string> {
  const key = customerKey.trim().toLowerCase();
  const { rows } = await getClient().query(
    `select 1 from customer_metrics where customer_key = $1
     union all select 1 from customer_contact where customer_key = $1 limit 1`,
    [key],
  );
  if (!rows.length) throw new ToolRefusal(`No customer with the key "${customerKey}". Use search_customers to find the right key.`);
  return key;
}

export const overviewStats = defineTool({
  name: "overview_stats",
  title: "Headline numbers",
  description: "Headline totals for the whole customer base: customers, at-risk, at-risk VIPs, overdue reorders, VIPs and lifetime revenue. Start here to see where attention is needed.",
  risk: "read",
  input: {},
  example: {},
  summarize: () => "Read the headline numbers",
  run: async () => {
    const { rows } = await getClient().query(
      `select count(*)::int customers,
              count(*) filter (where lifecycle_stage='At-Risk')::int at_risk,
              count(*) filter (where lifecycle_stage='At-Risk' and frequency_band ilike '%vip%')::int at_risk_vip,
              count(*) filter (where reorder_status='overdue')::int overdue_reorders,
              count(*) filter (where health_status='VIP')::int vips,
              round(coalesce(sum(total_spent),0)::numeric,0) total_revenue
         from customer_metrics`,
      [],
    );
    return rows[0];
  },
});

export const searchCustomers = defineTool({
  name: "search_customers",
  title: "Search customers",
  description: "Find customers by name or email. Returns each one's customerKey (needed by every other customer tool) with lifecycle stage, health, lifetime spend and last order date.",
  risk: "read",
  input: { query: z.string().min(1).max(120), limit: z.number().int().min(1).max(25).optional() },
  example: { query: "ana" },
  summarize: (a) => `Searched customers for "${a.query}"`,
  run: async (a) => {
    const { rows } = await getClient().query(
      `select customer_key, first_name, last_name, email, lifecycle_stage, rfm_segment, health_status,
              health_score, total_spent, last_order_at, reorder_status
         from customer_metrics
        where lower(email) like $1 or lower(coalesce(first_name,'') || ' ' || coalesce(last_name,'')) like $1
        order by total_spent desc, customer_key limit $2`,
      [like(a.query), clamp(a.limit, 12, 25)],
    );
    return { count: rows.length, customers: rows };
  },
});

export const getCustomer = defineTool({
  name: "get_customer",
  title: "Customer snapshot",
  description: "The full picture of one customer by customerKey: lifecycle, health, spend, order cadence, reorder status and their tags. Read this before proposing anything for a customer.",
  risk: "read",
  input: { customerKey },
  example: { customerKey: "ana@example.com" },
  summarize: (a) => `Read the snapshot for ${a.customerKey}`,
  subject: (a) => ({ entity: "customer", entityId: a.customerKey, customerKey: a.customerKey }),
  run: async (a) => {
    const key = await requireCustomer(a.customerKey);
    const { rows } = await getClient().query(`select * from customer_metrics where customer_key = $1`, [key]);
    return { customer: rows[0] ?? { customer_key: key }, tags: await listTags(key) };
  },
});

export const listLapsedCustomers = defineTool({
  name: "list_lapsed_customers",
  title: "Lapsed customers",
  description: "Churned and at-risk customers who have spent money before, highest lifetime spend first. The win-back worklist.",
  risk: "read",
  input: { limit: z.number().int().min(1).max(50).optional() },
  example: { limit: 20 },
  summarize: () => "Listed lapsed customers",
  run: async (a) => {
    const { rows } = await getClient().query(
      `select customer_key, first_name, last_name, email, lifecycle_stage, total_spent, last_order_at
         from customer_metrics where lifecycle_stage in ('Churned','At-Risk') and coalesce(total_spent,0) > 0
        order by total_spent desc, customer_key limit $1`,
      [clamp(a.limit, 25, 50)],
    );
    return { count: rows.length, customers: rows };
  },
});

export const listAtRiskVips = defineTool({
  name: "list_at_risk_vips",
  title: "At-risk VIPs",
  description: "VIP customers who are now at risk of leaving, highest lifetime spend first. The accounts most worth a person's attention today.",
  risk: "read",
  input: { limit: z.number().int().min(1).max(30).optional() },
  example: { limit: 10 },
  summarize: () => "Listed at-risk VIPs",
  run: async (a) => {
    const { rows } = await getClient().query(
      `select customer_key, first_name, last_name, email, total_spent, last_order_at, reorder_status
         from customer_metrics where lifecycle_stage = 'At-Risk' and frequency_band ilike '%vip%'
        order by total_spent desc, customer_key limit $1`,
      [clamp(a.limit, 10, 30)],
    );
    return { count: rows.length, customers: rows };
  },
});
