/** Robust MCP server exposing Roveki CRM as tools for external AI clients
 * (Claude, etc.). Streamable-HTTP, gated by a bearer token (mcpApiKey).
 * Connect URL: https://<app>/api/mcp/mcp  ·  Authorization: Bearer <mcpApiKey> */
import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { z } from "zod";
import { getClient } from "@/db";
import { getCredentials, getMcpReadOnly, getMcpRoleAccess } from "@/lib/settings";
import { secretsMatch } from "@/lib/auth/auth";
import { roleCanUseMcp } from "@/lib/roles";
import { getUserByMcpKey } from "@/lib/auth/users";
import { executeAction } from "@/lib/mcp/actions";
import { escapeLike } from "@/lib/crm/contact-search";
import { isStoreOn } from "@/lib/plugins";

export const maxDuration = 60;

const out = (data: unknown) => ({
  content: [{ type: "text" as const, text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }],
});
const like = (s: string) => `%${escapeLike(s.toLowerCase())}%`; // "%" must not match everything

async function systemUserId(): Promise<number | null> {
  const { rows } = await getClient().query("select id from users where role = 'admin' order by id limit 1", []);
  return (rows[0]?.id as number | undefined) ?? null;
}

/** Who a write is attributed to. verifyToken stamps `clientId = "user:<id>"` for
 * a PERSONAL key — attribute the note/task/tag to that user (the whole point of
 * per-user keys: real audit trails + task ownership). The global workspace key
 * (`roveki`) has no owner, so it falls back to the first admin. Re-checks the
 * user is still active (the key could have been revoked since the client
 * connected). */
async function actingUserId(extra: { authInfo?: { clientId?: string } }): Promise<number | null> {
  const m = extra?.authInfo?.clientId?.match(/^user:(\d+)$/);
  if (m) {
    const id = Number(m[1]);
    const { rows } = await getClient().query("select id from users where id = $1 and active = true", [id]);
    return rows[0] ? id : null;
  }
  return systemUserId();
}

/** Who a customer is. With the store off the staff door returns only these:
 * spend, orders, lifecycle, health and reorder columns exist because of a store. */
const IDENTITY_COLUMNS = "customer_key, source, email, first_name, last_name";
const SEARCH_STORE_COLUMNS = `customer_key, first_name, last_name, email, lifecycle_stage, rfm_segment, health_status,
                    health_score, total_spent, last_order_at, reorder_status`;

/** One handler per store state (at most two are ever built). The tools that read
 * orders, spend and products are registered only while the store is on, so with
 * it off they are not listed and cannot be called. */
function buildHandler(storeOn: boolean) {
  return createMcpHandler(
    (server) => {
      server.registerTool(
        "search_customers",
        {
          description: storeOn
            ? "Search customers by name or email. Returns key CRM metrics (health, RFM, lifecycle, spend)."
            : "Search customers by name or email.",
          inputSchema: { query: z.string(), limit: z.number().optional() },
          annotations: { title: "Search customers", readOnlyHint: true, openWorldHint: false },
        },
        async ({ query, limit }) => {
          const { rows } = await getClient().query(
            `select ${storeOn ? SEARCH_STORE_COLUMNS : IDENTITY_COLUMNS}
               from customer_metrics
              where lower(email) like $1 or lower(coalesce(first_name,'') || ' ' || coalesce(last_name,'')) like $1
              order by ${storeOn ? "total_spent desc, " : ""}customer_key limit $2`,
            [like(query), Math.min(Math.max(limit ?? 12, 1), 25)],
          );
          return out({ count: rows.length, customers: rows });
        },
      );

      server.registerTool(
        "get_customer",
        {
          description: "Full CRM snapshot for one customer by exact customer_key (their email).",
          inputSchema: { customerKey: z.string() },
          annotations: { title: "Get customer snapshot", readOnlyHint: true, openWorldHint: false },
        },
        async ({ customerKey }) => {
          const { rows } = await getClient().query(
            `select ${storeOn ? "*" : IDENTITY_COLUMNS} from customer_metrics where customer_key = $1`,
            [customerKey],
          );
          return out(rows[0] ?? { error: "not found" });
        },
      );

      if (storeOn) {
        server.registerTool(
          "list_at_risk_vips",
          {
            description: "At-risk VIP customers (lifecycle At-Risk + VIP band) ranked by value.",
            inputSchema: { limit: z.number().optional() },
            annotations: { title: "List at-risk VIPs", readOnlyHint: true, openWorldHint: false },
          },
          async ({ limit }) => {
            const { rows } = await getClient().query(
              `select customer_key, first_name, last_name, email, total_spent, last_order_at, reorder_status
                 from customer_metrics where lifecycle_stage = 'At-Risk' and frequency_band ilike '%vip%'
                order by total_spent desc, customer_key limit $1`,
              [Math.min(Math.max(limit ?? 10, 1), 30)],
            );
            return out({ count: rows.length, customers: rows });
          },
        );

        server.registerTool(
          "overview_stats",
          {
            description: "High-level CRM health: customers, at-risk, at-risk VIP, overdue reorders, VIPs, revenue (ex-VAT).",
            inputSchema: {},
            annotations: { title: "CRM overview stats", readOnlyHint: true, openWorldHint: false },
          },
          async () => {
            const { rows } = await getClient().query(
              `select count(*)::int customers,
                      count(*) filter (where lifecycle_stage='At-Risk')::int at_risk,
                      count(*) filter (where lifecycle_stage='At-Risk' and frequency_band ilike '%vip%')::int at_risk_vip,
                      count(*) filter (where reorder_status='overdue')::int overdue,
                      count(*) filter (where health_status='VIP')::int vips,
                      round(coalesce(sum(total_spent),0)::numeric,0) total_revenue
                 from customer_metrics`,
              [],
            );
            return out(rows[0]);
          },
        );

        server.registerTool(
          "search_products",
          {
            description: "Search products by name or brand with sales metrics (units, revenue, buyers).",
            inputSchema: { query: z.string() },
            annotations: { title: "Search products", readOnlyHint: true, openWorldHint: false },
          },
          async ({ query }) => {
            const { rows } = await getClient().query(
              `select product_id, name, brand, units_sold, revenue, buyers_count
                 from product_replenishment where lower(name) like $1 or lower(coalesce(brand,'')) like $1
                order by revenue desc nulls last limit 12`,
              [like(query)],
            );
            return out({ count: rows.length, products: rows });
          },
        );

        server.registerTool(
          "list_lapsed",
          {
            description: "Lapsed high-value customers (churned/at-risk) for win-back, by lifetime spend.",
            inputSchema: { limit: z.number().optional() },
            annotations: { title: "List lapsed customers", readOnlyHint: true, openWorldHint: false },
          },
          async ({ limit }) => {
            const { rows } = await getClient().query(
              `select customer_key, first_name, last_name, email, lifecycle_stage, total_spent, last_order_at
                 from customer_metrics where lifecycle_stage in ('Churned','At-Risk') and coalesce(total_spent,0) > 0
                order by total_spent desc, customer_key limit $1`,
              [Math.min(Math.max(limit ?? 25, 1), 50)],
            );
            return out({ count: rows.length, customers: rows });
          },
        );
      }

      // --- writes (audited, attributed to a system admin) ---
      server.registerTool(
        "create_note",
        {
          description: "Add an internal note to a customer.",
          inputSchema: { customerKey: z.string(), body: z.string(), type: z.string().optional() },
          annotations: { title: "Create customer note", readOnlyHint: false, destructiveHint: false, idempotentHint: false },
        },
        async ({ customerKey, body, type }, extra) => {
          if (await getMcpReadOnly()) return out({ error: "MCP server is in read-only mode — writes are disabled by an admin." });
          const uid = await actingUserId(extra);
          if (!uid) return out({ error: "no acting user" });
          return out(await executeAction({ kind: "note", customerKey, body, type: type ?? null }, uid));
        },
      );

      server.registerTool(
        "create_task",
        {
          description: "Create a follow-up task for a customer.",
          inputSchema: {
            customerKey: z.string(),
            title: z.string(),
            type: z.string().optional(),
            priority: z.string().optional(),
            dueInDays: z.number().optional(),
          },
          annotations: { title: "Create follow-up task", readOnlyHint: false, destructiveHint: false, idempotentHint: false },
        },
        async ({ customerKey, title, type, priority, dueInDays }, extra) => {
          if (await getMcpReadOnly()) return out({ error: "MCP server is in read-only mode — writes are disabled by an admin." });
          const uid = await actingUserId(extra);
          if (!uid) return out({ error: "no acting user" });
          const dueAt = typeof dueInDays === "number" ? new Date(Date.now() + dueInDays * 86_400_000).toISOString() : null;
          return out(
            await executeAction({ kind: "task", customerKey, title, type: type ?? null, priority: priority ?? null, dueAt }, uid),
          );
        },
      );

      server.registerTool(
        "add_tag",
        {
          description: "Add a tag/label to a customer (e.g. VIP, win-back).",
          inputSchema: { customerKey: z.string(), tag: z.string() },
          annotations: { title: "Add customer tag", readOnlyHint: false, destructiveHint: false, idempotentHint: true },
        },
        async ({ customerKey, tag }, extra) => {
          if (await getMcpReadOnly()) return out({ error: "MCP server is in read-only mode — writes are disabled by an admin." });
          const uid = await actingUserId(extra);
          if (!uid) return out({ error: "no acting user" });
          return out(await executeAction({ kind: "tag", customerKey, tag }, uid));
        },
      );
    },
    {
      // Server-level guidance the connecting AI client sees on initialize — helps it
      // pick the right tool and understand the data model (2026 MCP guidance).
      instructions: storeOn
        ? "Read + write access to Roveki CRM's customer 360. A 'customerKey' is the " +
          "customer's email address — call search_customers or search_products to discover " +
          "keys before get_customer. Read metrics come from the customer_metrics view " +
          "(health, RFM, lifecycle stage, lifetime spend, reorder status). Prefer the " +
          "narrowest read tool: overview_stats for headline totals, list_at_risk_vips and " +
          "list_lapsed for retention/win-back. The write tools (create_note, create_task, " +
          "add_tag) act on behalf of the connected user and are audited; they are refused " +
          "when the workspace has put the MCP server in read-only mode."
        : "Read + write access to Roveki CRM's customer records. A 'customerKey' is the " +
          "customer's email address — call search_customers to discover keys before " +
          "get_customer. The write tools (create_note, create_task, add_tag) act on " +
          "behalf of the connected user and are audited; they are refused when the " +
          "workspace has put the MCP server in read-only mode.",
    },
    { basePath: "/api/mcp", maxDuration: 60, verboseLogs: false },
  );
}

const handlers = new Map<boolean, (req: Request) => Response | Promise<Response>>();
async function handler(req: Request): Promise<Response> {
  const storeOn = await isStoreOn();
  let h = handlers.get(storeOn);
  if (!h) {
    h = buildHandler(storeOn);
    handlers.set(storeOn, h);
  }
  return h(req);
}

async function verifyToken(_req: Request, bearer?: string) {
  if (!bearer) return undefined;
  // Advertise write scope only when the server isn't in read-only mode (the write
  // tools also enforce this at call time, so this is just honest advertising).
  const scopes = (await getMcpReadOnly()) ? ["crm:read"] : ["crm:read", "crm:write"];
  // Global key (Settings → API) — the original org-wide token.
  const key = (await getCredentials()).mcpApiKey;
  if (secretsMatch(bearer, key)) {
    return { token: bearer, clientId: "roveki", scopes };
  }
  // Personal key ("mcp_…", generated in Settings → Account) — one per user,
  // revocable individually without rotating everyone's access. Gated by the
  // owner's user level (Super Admin → Roles → MCP access); the workspace key
  // above is unaffected. Admin is always allowed.
  const owner = await getUserByMcpKey(bearer);
  if (owner && roleCanUseMcp(owner.role, await getMcpRoleAccess())) {
    return { token: bearer, clientId: `user:${owner.id}`, scopes };
  }
  return undefined;
}

const authed = withMcpAuth(handler, verifyToken, { required: true });
export { authed as GET, authed as POST, authed as DELETE };
