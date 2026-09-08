/** Kaisha — the Derma CRM copilot. Runs a tool-calling loop over the configured
 * Vercel AI Gateway: read tools execute immediately; propose_* tools collect
 * write actions for the user to approve (never applied by the model). */
import { generateText, tool, stepCountIs, createGateway, type ToolSet } from "ai";
import { z } from "zod";
import { getClient } from "@/db";
import { monthlyRevenue } from "@/lib/analytics/insights";
import { spendPercentiles } from "@/lib/analytics/queries";
import { getCredentials, gatewayEnvAvailable, resolveGatewayModel } from "@/lib/settings";
import { isPluginEnabled, enabledPluginIds } from "@/lib/plugins";
import { findGuides, readGuide } from "@/lib/help/for-agent";
import { isAllowedAgentModel } from "./agent-models";
import { describeAction, type AgentAction, type AgentProposal } from "./agent-actions";
import { describeAiError } from "@/lib/crm/ai-errors";
import { atLeastRole, ROLE_META, ROLES, type Role } from "@/lib/roles";
import { escapeLike } from "@/lib/crm/contact-search";

/** Derived, not hard-coded: whichever role has the lowest rank. A new
 * lower-privilege role must not silently become a more permissive default. */
const LEAST_PRIVILEGED_ROLE: Role = [...ROLES].sort((a, b) => ROLE_META[a].rank - ROLE_META[b].rank)[0];

export interface AgentTurn {
  role: "user" | "assistant";
  content: string;
}

export interface AgentResult {
  reply: string;
  proposals: AgentProposal[];
  /** Up to 3 short "next logical step" prompts, shown as a bubble above the composer. */
  suggestions?: string[];
  error?: string;
}

const SYSTEM = `You are Kaisha, the AI copilot for "Derma CRM", used by staff at a B2B skincare/aesthetics distributor (dermadirect.co.uk).
Your job: help the team understand customers, spot risks (at-risk accounts, overdue reorders, stuck deals), and take the next best action.

Rules:
- ALWAYS use the read tools to look up real data before answering. Never invent customers, emails, numbers, deals or order history. If a read tool exists for what's asked (customers, at-risk accounts, overdue reorders, products, sales pipeline / stuck deals, revenue trend, top products, cross-sell affinity, spend distribution), call it — don't say you lack access when a tool is available.
- You can answer analytics questions from real data: revenue_trend (monthly revenue/orders), top_products, product_cross_sell ("buyers of X also buy…"), spend_distribution. Read the figures back; never estimate a number a tool can give you.
- A customer's "customer_key" is their email address. Money is GBP and revenue/deal values are ex-VAT.
- When the user wants to record something — a note, a follow-up task, or a tag/label — call the matching propose_* tool. These do NOT take effect immediately; they are surfaced to the user for one-click approval. After proposing, tell the user plainly what you've queued.
- You cannot send messages to customers, change ownership, edit orders or deals, or delete anything. If asked, explain that and offer a note/task instead.
- Be concise and practical. Prefer short paragraphs and tight bullet lists. Surface customer_keys so the user can click through.

## Product questions (the in-app guides)
- For ANY "how do I…", "where is…", "why can't I see…", "what does this setting do" question, call search_docs FIRST and answer from what it returns. Call get_doc when the excerpt isn't enough to be precise.
- CITE, NEVER INVENT, A LINK. The only /help links you may write are hrefs returned verbatim by search_docs or get_doc. Never construct, guess, shorten or "correct" a /help/... path, and never link a guide you have not seen in a tool result. If search_docs finds nothing, say the guides don't cover it yet and point at /help — do not improvise a path.
- Cite at the end, on its own line, at most twice: Read more: [<title>](<href>)
- If a guide lists requirements, repeat them. When "available" is false, say the feature is switched off in this workspace and an admin enables it in Super Admin → Plugins.
- Guides describe the PRODUCT. Any figure or example inside one is illustrative — never read it back as this workspace's data.`;

export async function runAgent(
  history: AgentTurn[],
  /**
   * `role` gates the pipeline tools. It defaults to the LOWEST-privilege role,
   * so a caller that forgets to pass it gets no deal data rather than all of it
   * — the safe direction for a gate whose omission is invisible.
   */
  opts?: { model?: string; role?: Role },
): Promise<AgentResult> {
  const creds = await getCredentials();
  const gatewayOk = Boolean(creds.aiGatewayApiKey) || gatewayEnvAvailable();
  if (!gatewayOk) {
    return {
      reply: "",
      proposals: [],
      error:
        "The CRM agent runs through the Vercel AI Gateway. Add it in Settings → AI APIs (an Anthropic-only key powers summaries, but the agent needs the gateway).",
    };
  }

  // Honour a per-chat model pick from the UI (validated against the allow-list);
  // otherwise fall back to the workspace-configured model.
  const picked = isAllowedAgentModel(opts?.model) ? opts?.model : undefined;
  const modelId = resolveGatewayModel(picked ?? creds.aiSummaryModel);
  const gw = creds.aiGatewayApiKey ? createGateway({ apiKey: creds.aiGatewayApiKey }) : null;
  const model = gw ? gw(modelId) : modelId;

  // Deals is a plugin — only expose pipeline tools (and claim pipeline access)
  // when it's enabled for this workspace.
  const [dealsPluginOn, enabledPlugins] = await Promise.all([isPluginEnabled("deals"), enabledPluginIds()]);
  // The plugin flag says the FEATURE exists, not that this caller may see it.
  // Kaisha is reachable by `support` (its gate is canSeeCommerce, and support
  // has analytics access), and list_stuck_deals hands back deal titles, values
  // and owners — the same data /deals, /pipeline, /api/deals and ⌘K all refuse
  // that role. v0.5.230 fixed the contact 360 and missed this, because the
  // deal-visibility scan looks for helper names and these tools query directly.
  const dealsOn = dealsPluginOn && atLeastRole(opts?.role ?? LEAST_PRIVILEGED_ROLE, "sales");

  // Custom "trainer" instructions + temperature from Settings → AI customization.
  const instructions = creds.aiInstructions?.trim();
  const baseSystem = dealsOn
    ? SYSTEM
    : `${SYSTEM}\n\n## Note\nThe sales pipeline / deals feature is not enabled in this workspace — you have no deal data, so say so plainly if asked about deals.`;
  const system = instructions ? `${baseSystem}\n\n## Team instructions\n${instructions}` : baseSystem;
  const tNum = Number(creds.aiTemperature);
  const temperature = Number.isFinite(tNum) && tNum >= 0 && tNum <= 1 ? tNum : 0.2;

  const proposals: AgentProposal[] = [];
  function propose(action: AgentAction) {
    const id = `p${proposals.length + 1}`;
    proposals.push({ id, action, label: describeAction(action) });
    return { proposed: true, summary: describeAction(action), note: "Queued for the user's approval — not yet applied." };
  }

  const c = getClient();
  const like = (s: string) => `%${escapeLike(s.toLowerCase())}%`; // "%" must not match everything

  const baseTools = {
    search_docs: tool({
      description:
        "Search this app's own guides — how to do something, where a feature lives, what a setting means, which role or plugin something needs. Use for ANY question about how the APP works. NOT for customer, order, deal or revenue data.",
      inputSchema: z.object({
        query: z.string().describe("the user's question, or 2-6 keywords from it"),
        limit: z.number().optional(),
      }),
      execute: async ({ query, limit }) => {
        const guides = findGuides(query, limit ?? 4, enabledPlugins);
        return {
          count: guides.length,
          guides,
          ...(guides.length === 0
            ? { note: "Nothing matched. Say the guides don't cover this yet and point at /help. Do not invent a /help path." }
            : {}),
        };
      },
    }),
    get_doc: tool({
      description:
        "Read one guide in full. Only accepts an href returned by search_docs. Use when the excerpt isn't enough to answer precisely — multi-step setup, exact field names.",
      inputSchema: z.object({ href: z.string().describe("an exact href from a search_docs result") }),
      execute: async ({ href }) => readGuide(href),
    }),
    search_customers: tool({
      description: "Search customers by name or email. Returns up to 12 matches with key CRM metrics.",
      inputSchema: z.object({
        query: z.string().describe("a name or email fragment"),
        limit: z.number().optional(),
      }),
      execute: async ({ query, limit }) => {
        const { rows } = await c.query(
          `SELECT customer_key, first_name, last_name, email, lifecycle_stage, rfm_segment,
                  health_status, health_score, total_spent, last_order_at, reorder_status
             FROM customer_metrics
            WHERE lower(email) LIKE $1
               OR lower(coalesce(first_name,'') || ' ' || coalesce(last_name,'')) LIKE $1
            ORDER BY total_spent DESC, customer_key
            LIMIT $2`,
          [like(query), Math.min(Math.max(limit ?? 12, 1), 25)],
        );
        return { count: rows.length, customers: rows };
      },
    }),

    get_customer: tool({
      description: "Get one customer's full CRM snapshot by their exact customer_key (email).",
      inputSchema: z.object({ customerKey: z.string() }),
      execute: async ({ customerKey }) => {
        const { rows } = await c.query(
          `SELECT customer_key, email, first_name, last_name, orders_count, total_spent, aov,
                  first_order_at, last_order_at, recency_days, median_interpurchase_days,
                  predicted_next_order_at, reorder_status, rfm_segment, lifecycle_stage,
                  frequency_band, clv, health_score, health_status
             FROM customer_metrics WHERE customer_key = $1`,
          [customerKey],
        );
        return rows[0] ?? { error: "No customer with that key." };
      },
    }),

    list_at_risk_customers: tool({
      description:
        "List at-risk customers (lifecycle At-Risk) by value — the accounts most worth saving. Set vipOnly=true for just the at-risk VIPs (VIP frequency band).",
      inputSchema: z.object({
        vipOnly: z.boolean().optional().describe("only at-risk VIPs (default false = all at-risk)"),
        limit: z.number().optional(),
      }),
      execute: async ({ vipOnly, limit }) => {
        const { rows } = await c.query(
          `SELECT customer_key, first_name, last_name, email, total_spent, last_order_at, reorder_status, health_status, frequency_band
             FROM customer_metrics
            WHERE lifecycle_stage = 'At-Risk'
              ${vipOnly ? "AND frequency_band ILIKE '%vip%'" : ""}
            ORDER BY total_spent DESC, customer_key
            LIMIT $1`,
          [Math.min(Math.max(limit ?? 10, 1), 30)],
        );
        return { count: rows.length, vipOnly: Boolean(vipOnly), customers: rows };
      },
    }),

    list_overdue_reorders: tool({
      description: "List customers whose predicted reorder is overdue — accounts due a restock nudge, ranked by value.",
      inputSchema: z.object({ limit: z.number().optional() }),
      execute: async ({ limit }) => {
        const { rows } = await c.query(
          `SELECT customer_key, first_name, last_name, email, total_spent, last_order_at,
                  predicted_next_order_at, health_status, lifecycle_stage
             FROM customer_metrics
            WHERE reorder_status = 'overdue'
            ORDER BY total_spent DESC, customer_key
            LIMIT $1`,
          [Math.min(Math.max(limit ?? 10, 1), 30)],
        );
        return { count: rows.length, customers: rows };
      },
    }),

    overview_stats: tool({
      description: "High-level CRM health: total customers, at-risk and at-risk-VIP counts, overdue reorders, VIPs, and total revenue (ex-VAT).",
      inputSchema: z.object({}),
      execute: async () => {
        const { rows } = await c.query(
          `SELECT count(*)::int AS customers,
                  count(*) FILTER (WHERE lifecycle_stage = 'At-Risk')::int AS at_risk,
                  count(*) FILTER (WHERE lifecycle_stage = 'At-Risk' AND frequency_band ILIKE '%vip%')::int AS at_risk_vip,
                  count(*) FILTER (WHERE reorder_status = 'overdue')::int AS overdue,
                  count(*) FILTER (WHERE health_status = 'VIP')::int AS vips,
                  round(coalesce(sum(total_spent),0)::numeric, 0) AS total_revenue
             FROM customer_metrics`,
          [],
        );
        return rows[0];
      },
    }),

    search_products: tool({
      description: "Search products by name or brand. Returns sales metrics (units, revenue, buyers).",
      inputSchema: z.object({ query: z.string() }),
      execute: async ({ query }) => {
        const { rows } = await c.query(
          `SELECT product_id, name, brand, units_sold, revenue, buyers_count, median_cycle_days
             FROM product_replenishment
            WHERE lower(name) LIKE $1 OR lower(coalesce(brand,'')) LIKE $1
            ORDER BY revenue DESC NULLS LAST
            LIMIT 12`,
          [like(query)],
        );
        return { count: rows.length, products: rows };
      },
    }),

    // --- analytics ("ask your data") — curated, deterministic, read-only ---
    revenue_trend: tool({
      description:
        "Revenue and order count by month for the last N months (default 6). Figures are gross inc-VAT order totals in the store currency. Use for 'how's revenue trending', month-over-month comparisons.",
      inputSchema: z.object({ months: z.number().int().min(1).max(24).optional() }),
      execute: async ({ months }) => {
        const rows = await monthlyRevenue(months ?? 6);
        return { months: rows };
      },
    }),

    top_products: tool({
      description: "Best-selling products by revenue (units sold, revenue, buyers). Use for 'top products', 'best sellers'.",
      inputSchema: z.object({ limit: z.number().int().min(1).max(25).optional() }),
      execute: async ({ limit }) => {
        const { rows } = await c.query(
          `SELECT product_id, name, brand, units_sold, revenue, buyers_count
             FROM product_replenishment
            ORDER BY revenue DESC NULLS LAST
            LIMIT $1`,
          [limit ?? 10],
        );
        return { products: rows };
      },
    }),

    product_cross_sell: tool({
      description:
        "Market-basket cross-sell: for a given product, the products its buyers most also buy (with confidence and lift). Use for 'what do buyers of X also buy', cross-sell ideas.",
      inputSchema: z.object({ product: z.string().describe("product name (or part of it)") }),
      execute: async ({ product }) => {
        const { rows } = await c.query(
          `SELECT pa.product_b_name AS also_buys,
                  pa.pair_count,
                  round(pa.confidence::numeric, 2) AS confidence,
                  round(pa.lift::numeric, 2) AS lift
             FROM product_affinity pa
            WHERE pa.product_a = (
                    SELECT product_id FROM product_replenishment
                     WHERE lower(name) LIKE $1
                     ORDER BY revenue DESC NULLS LAST LIMIT 1)
            ORDER BY pa.lift DESC NULLS LAST
            LIMIT 10`,
          [like(product)],
        );
        return { count: rows.length, pairs: rows };
      },
    }),

    spend_distribution: tool({
      description: "Customer spend percentiles (p50/p80/p90, ex-VAT lifetime spend). Use to judge what counts as a high-value customer.",
      inputSchema: z.object({}),
      execute: async () => spendPercentiles(),
    }),

    // --- write proposals (require user approval) ---
    propose_note: tool({
      description: "Propose adding an internal note to a customer. Requires user approval before it is saved.",
      inputSchema: z.object({
        customerKey: z.string().describe("the customer's email/key"),
        body: z.string(),
        type: z.string().optional().describe("note | call | meeting | email (optional)"),
      }),
      execute: async ({ customerKey, body, type }) => propose({ kind: "note", customerKey, body, type: type ?? null }),
    }),

    propose_task: tool({
      description: "Propose creating a follow-up task for a customer. Requires user approval before it is created.",
      inputSchema: z.object({
        customerKey: z.string(),
        title: z.string(),
        type: z.string().optional(),
        priority: z.string().optional().describe("low | normal | high"),
        dueInDays: z.number().optional().describe("days from today the task is due"),
      }),
      execute: async ({ customerKey, title, type, priority, dueInDays }) => {
        const dueAt = typeof dueInDays === "number" ? new Date(Date.now() + dueInDays * 86_400_000).toISOString() : null;
        return propose({ kind: "task", customerKey, title, type: type ?? null, priority: priority ?? null, dueAt });
      },
    }),

    propose_tag: tool({
      description: "Propose adding a tag/label to a customer (e.g. 'VIP', 'win-back'). Requires user approval.",
      inputSchema: z.object({ customerKey: z.string(), tag: z.string() }),
      execute: async ({ customerKey, tag }) => propose({ kind: "tag", customerKey, tag }),
    }),
  };

  // Sales-pipeline read tools — only when the deals plugin is on. A deal is
  // "open" until it reaches a terminal stage (converted/lost) or is closed;
  // "stuck" = open with no update for a while. Values are ex-VAT estimates.
  const dealsTools: ToolSet = dealsOn
    ? {
        list_stuck_deals: tool({
          description:
            "List open pipeline deals that have gone quiet (no update in a while) — the deals most likely stuck and worth a nudge. Ranked by value.",
          inputSchema: z.object({
            idleDays: z.number().optional().describe("min days since last update to count as stuck (default 14)"),
            limit: z.number().optional(),
          }),
          execute: async ({ idleDays, limit }: { idleDays?: number; limit?: number }) => {
            const days = Math.min(Math.max(idleDays ?? 14, 1), 365);
            const { rows } = await c.query(
              `SELECT d.id, d.title, d.stage, round(coalesce(d.value,0)::numeric, 0) AS value,
                      extract(day from now() - d.updated_at)::int AS days_since_update,
                      d.expected_close_at, d.customer_key, d.company_name, u.name AS owner
                 FROM deals d LEFT JOIN users u ON u.id = d.owner_id
                WHERE d.closed_at IS NULL AND d.stage NOT IN ('converted', 'lost')
                  AND d.updated_at < now() - make_interval(days => $1)
                ORDER BY d.value DESC NULLS LAST
                LIMIT $2`,
              [days, Math.min(Math.max(limit ?? 10, 1), 30)],
            );
            return { count: rows.length, idle_days_threshold: days, deals: rows };
          },
        }),

        pipeline_summary: tool({
          description:
            "Sales pipeline snapshot: open deals grouped by stage with count and total value (ex-VAT), plus the overall open pipeline value.",
          inputSchema: z.object({}),
          execute: async () => {
            const { rows } = await c.query(
              `SELECT stage, count(*)::int AS deals, round(coalesce(sum(value),0)::numeric, 0) AS value
                 FROM deals
                WHERE closed_at IS NULL AND stage NOT IN ('converted', 'lost')
                GROUP BY stage
                ORDER BY value DESC NULLS LAST`,
              [],
            );
            const total = rows.reduce((s, r) => s + Number((r as { value?: number }).value ?? 0), 0);
            return { by_stage: rows, open_pipeline_value: total };
          },
        }),

        deals_for_customer: tool({
          description: "List the sales deals attached to a customer by their exact customer_key (email).",
          inputSchema: z.object({ customerKey: z.string() }),
          execute: async ({ customerKey }: { customerKey: string }) => {
            const { rows } = await c.query(
              `SELECT id, title, stage, round(coalesce(value,0)::numeric, 0) AS value,
                      expected_close_at, closed_at, extract(day from now() - updated_at)::int AS days_since_update
                 FROM deals WHERE customer_key = $1 ORDER BY updated_at DESC`,
              [customerKey],
            );
            return { count: rows.length, deals: rows };
          },
        }),
      }
    : {};

  const tools: ToolSet = { ...baseTools, ...dealsTools };

  const messages = history
    .filter((h) => (h.role === "user" || h.role === "assistant") && h.content?.trim())
    .slice(-16)
    .map((h) => ({ role: h.role, content: h.content }));

  if (messages.length === 0) {
    return {
      reply: `Ask me about a customer, at-risk accounts, overdue reorders${dealsOn ? ", stuck deals" : ""}, products, revenue trends or cross-sell — or tell me to log a note, task or tag.`,
      proposals: [],
    };
  }

  try {
    const result = await generateText({
      model,
      system,
      messages,
      tools,
      stopWhen: stepCountIs(8),
      temperature,
    });
    const reply =
      result.text?.trim() || (proposals.length ? "I've prepared the action(s) below — approve to apply." : "(no response)");
    const suggestions = await suggestNextSteps(model, messages, reply);
    return { reply, proposals, suggestions };
  } catch (err) {
    // Never put the provider's raw string in the chat. It arrives as an SDK
    // retry wrapper around a billing message and a percent-encoded upgrade URL,
    // which tells the person in front of it nothing about what to do. Log the
    // real thing, show a sentence.
    console.error("[agent] model call failed:", err);
    return { reply: "", proposals: [], error: describeAiError(err).message };
  }
}

/**
 * Ask the model for the user's likely NEXT 1–3 steps given the exchange so far —
 * rendered as the "next logic" recommendation bubble above the composer. Cheap and
 * best-effort: a failure or unparseable reply just yields no suggestions (the
 * bubble simply doesn't show), so it never breaks or slows a response meaningfully.
 */
async function suggestNextSteps(
  model: Parameters<typeof generateText>[0]["model"],
  priorMessages: Array<{ role: "user" | "assistant"; content: string }>,
  reply: string,
): Promise<string[]> {
  try {
    const { text } = await generateText({
      model,
      system:
        "You propose the user's most likely NEXT actions in a CRM copilot chat. " +
        "Given the conversation, return 1–3 short next steps the user could send next — " +
        "each a question or command, at most 9 words, specific to what was just discussed " +
        "(e.g. reference a named customer, deal or metric already mentioned). " +
        "Return ONLY a compact JSON array of strings — no prose, no markdown, no object keys.",
      messages: [...priorMessages, { role: "assistant" as const, content: reply.slice(0, 2000) }],
      temperature: 0.4,
    });
    const match = text.match(/\[[\s\S]*\]/);
    if (!match) return [];
    const parsed: unknown = JSON.parse(match[0]);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
      .map((s) => s.trim())
      .slice(0, 3);
  } catch {
    return [];
  }
}
