/**
 * Human-readable catalog of the MCP server's tools, shown on Settings → MCP so
 * a user can see exactly what a connected AI client can do before pasting a
 * key into it.
 *
 * KEEP IN SYNC with the registrations in src/app/api/mcp/[transport]/route.ts
 * (that file's registerTool calls are the runtime truth; this is its shop
 * window — add a row here whenever a tool is added there).
 */

export interface McpToolInfo {
  name: string;
  title: string;
  description: string;
  write: boolean;
  /** Registered only while the Online store plugin is on. */
  store?: boolean;
}

export const MCP_TOOLS: McpToolInfo[] = [
  {
    name: "search_customers",
    title: "Search customers",
    description: "Find customers by name or email, with health, RFM, lifecycle and spend.",
    write: false,
  },
  {
    name: "get_customer",
    title: "Get customer snapshot",
    description: "The full CRM snapshot for one customer (by their email).",
    write: false,
  },
  {
    name: "list_at_risk_vips",
    title: "List at-risk VIPs",
    description: "At-risk VIP customers ranked by value — the retention hit-list.",
    write: false,
    store: true,
  },
  {
    name: "overview_stats",
    title: "CRM overview stats",
    description: "Headline totals: customers, at-risk, overdue reorders, VIPs, revenue.",
    write: false,
    store: true,
  },
  {
    name: "search_products",
    title: "Search products",
    description: "Products by name or brand with units, revenue and buyer counts.",
    write: false,
    store: true,
  },
  {
    name: "list_lapsed",
    title: "List lapsed customers",
    description: "Churned/at-risk high-value customers for win-back, by lifetime spend.",
    write: false,
    store: true,
  },
  {
    name: "create_note",
    title: "Create customer note",
    description: "Add an internal note to a customer — audited, attributed to you.",
    write: true,
  },
  {
    name: "create_task",
    title: "Create follow-up task",
    description: "Create a follow-up task for a customer — audited, attributed to you.",
    write: true,
  },
  {
    name: "add_tag",
    title: "Add customer tag",
    description: "Tag a customer (e.g. VIP, win-back) — audited, attributed to you.",
    write: true,
  },
];
