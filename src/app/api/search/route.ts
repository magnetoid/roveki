import { NextResponse } from "next/server";
import { requireUser, AuthError } from "@/lib/session";
import { canSeeCommerce, atLeastRole, roleCanSee } from "@/lib/roles";
import { getRoleAccess } from "@/lib/settings";
import { getClient } from "@/db";
import { isPluginEnabled } from "@/lib/plugins";
import { searchContactsForPalette, escapeLike } from "@/lib/crm/contact-search";
import { searchHelp } from "@/lib/help";

export const dynamic = "force-dynamic";

export type SearchKind =
  | "contact"
  | "company"
  | "deal"
  | "product"
  | "note"
  | "task"
  | "conversation"
  | "segment"
  | "campaign"
  | "automation"
  | "event"
  | "user"
  | "doc";

export interface SearchItem {
  kind: SearchKind;
  label: string;
  sub: string | null;
  href: string;
}
export interface SearchGroup {
  type: string;
  items: SearchItem[];
}

type Rows<T> = Promise<{ rows: T[] }>;
const none = <T,>(): Rows<T> => Promise.resolve({ rows: [] as T[] });

/**
 * Global command-palette search across the whole app — contacts (by name, email,
 * phone, company or key), companies, deals, products, notes, tasks, conversations,
 * segments, campaigns, automations, calendar events and team. Cheap ILIKE lookups,
 * capped per group, run in parallel; plugin-gated entities are skipped when their
 * plugin is off, and private notes / private calendar events / private mailboxes
 * are filtered to what the caller may see. requireUser-gated.
 */
export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const params = new URL(req.url).searchParams;
    const q = (params.get("q") ?? "").trim().toLowerCase();
    if (q.length < 2) return NextResponse.json({ groups: [] });
    // escapeLike, not a bare `%${q}%`: the query is parameterised so this is
    // about correct RESULTS, not injection — typing "%" would otherwise match
    // the entire customer base across all twelve tables searched here.
    const like = `%${escapeLike(q)}%`;
    const c = getClient();
    const uid = user.id;
    const isAdmin = user.role === "admin";
    const canTeam = atLeastRole(user.role, "manager");

    const [dealsOn, commerceOn, campaignsOn, automationOn, companiesOn] = await Promise.all([
      isPluginEnabled("deals"),
      isPluginEnabled("commerce"),
      isPluginEnabled("campaigns"),
      isPluginEnabled("automation"),
      isPluginEnabled("companies"),
    ]);
    // Products are commerce data — gate on the role too (not just the plugin), so
    // a commerce-blind role (e.g. `crm`) can't enumerate the catalog via search.
    const roleAccess = await getRoleAccess();
    const commerce = commerceOn && canSeeCommerce(user.role, roleAccess);
    // Same rule for the rest: a plugin flag says the FEATURE exists, not that this
    // caller may see it. `support` (rank 1) is refused by the deals, segments,
    // campaigns and automation PAGES (all atLeastRole "sales"), but these groups
    // were gated on the plugin alone — so ⌘K handed a support user deal titles and
    // values, segment names, campaign subjects and automation names. Only products
    // and users had the role check; these four were the omission.
    const canPipeline = dealsOn && atLeastRole(user.role, "sales");
    const canMarketing = atLeastRole(user.role, "sales") && roleCanSee(user.role, "marketing", roleAccess);
    const canCampaigns = campaignsOn && canMarketing;
    const canAutomation = automationOn && canMarketing;
    const canSegments = canMarketing;

    // `scope` = the entity type of the page the user searched from; that type gets
    // a deeper result set (and the client shows it first). Whitelisted, so it's
    // safe to interpolate the resulting integer into the LIMIT.
    const scope = (params.get("scope") ?? "").toLowerCase();
    const lim = (base: number, key: string) => (scope === key ? base + 6 : base);
    // Private-row visibility fragments (uid is a session integer — safe to inline).
    const notePriv = isAdmin ? "" : `AND (is_private = false OR author_id = ${uid})`;
    const eventPriv = isAdmin ? "" : `AND (visibility = 'shared' OR owner_id = ${uid} OR created_by = ${uid})`;

    const [contacts, companies, dealRows, products, notes, tasks, convos, segments, campaigns, automations, events, team] =
      await Promise.all([
        // The contacts lookup lives in @/lib/crm/contact-search so it can be
        // tested — and because its OR spanned two tables, which no index could
        // ever serve. See the module header.
        searchContactsForPalette(like, lim(6, "contacts")).then((rows) => ({ rows })),
        // Companies is a plugin: off, there is no company page for a result to
        // open, so the group is not queried at all (contacts still match on
        // their company field through the contacts lookup above).
        companiesOn
          ? c.query<{ label: string; city: string | null; country: string | null }>(
              `SELECT company AS label, min(city) AS city, min(country) AS country
                 FROM customer_contact
                WHERE company IS NOT NULL AND company <> '' AND lower(company) LIKE $1
                GROUP BY company ORDER BY count(*) DESC LIMIT ${lim(5, "companies")}`,
              [like],
            )
          : none<{ label: string; city: string | null; country: string | null }>(),
        canPipeline
          ? c.query<{ id: number; label: string; sub: string | null }>(
              `SELECT id, title AS label, stage AS sub FROM deals
                WHERE lower(title) LIKE $1 OR lower(coalesce(company_name,'')) LIKE $1
                ORDER BY updated_at DESC NULLS LAST LIMIT ${lim(5, "deals")}`,
              [like],
            )
          : none<{ id: number; label: string; sub: string | null }>(),
        commerce
          ? c.query<{ id: number; label: string; sub: string | null }>(
              `SELECT id, name AS label, coalesce(nullif(brand,''), sku) AS sub FROM woo_products
                WHERE lower(coalesce(name,'')) LIKE $1 OR lower(coalesce(sku,'')) LIKE $1
                ORDER BY total_sales DESC NULLS LAST LIMIT ${lim(5, "products")}`,
              [like],
            )
          : none<{ id: number; label: string; sub: string | null }>(),
        c.query<{ customer_key: string | null; entity_type: string | null; entity_id: string | null; snippet: string }>(
          `SELECT customer_key, entity_type, entity_id, left(body, 90) AS snippet FROM notes
            WHERE lower(body) LIKE $1 ${notePriv}
            ORDER BY created_at DESC LIMIT ${lim(4, "notes")}`,
          [like],
        ),
        c.query<{ customer_key: string | null; title: string; status: string }>(
          `SELECT customer_key, title, status FROM tasks
            WHERE lower(title) LIKE $1 OR lower(coalesce(body,'')) LIKE $1
            ORDER BY (status = 'open') DESC, created_at DESC LIMIT ${lim(4, "tasks")}`,
          [like],
        ),
        c.query<{ customer_key: string | null; channel: string; subject: string | null; snippet: string }>(
          // Only shared-mailbox / non-email channels (mailbox_id NULL) — private
          // per-user mailboxes are never surfaced in global search.
          `SELECT customer_key, channel, subject, left(body, 90) AS snippet FROM messages
            WHERE mailbox_id IS NULL AND (lower(coalesce(subject,'')) LIKE $1 OR lower(body) LIKE $1)
            ORDER BY created_at DESC LIMIT ${lim(4, "conversations")}`,
          [like],
        ),
        canSegments
          ? c.query<{ id: number; name: string; category: string | null }>(
              `SELECT id, name, category FROM segments
                WHERE lower(name) LIKE $1 OR lower(coalesce(description,'')) LIKE $1
                ORDER BY name LIMIT ${lim(4, "segments")}`,
              [like],
            )
          : none<{ id: number; name: string; category: string | null }>(),
        canCampaigns
          ? c.query<{ id: number; name: string; sub: string | null }>(
              `SELECT id, name, coalesce(nullif(subject,''), channel) AS sub FROM campaigns
                WHERE lower(name) LIKE $1 OR lower(coalesce(subject,'')) LIKE $1
                ORDER BY id DESC LIMIT ${lim(4, "campaigns")}`,
              [like],
            )
          : none<{ id: number; name: string; sub: string | null }>(),
        canAutomation
          ? c.query<{ id: number; name: string }>(
              `SELECT id, name FROM automations
                WHERE lower(name) LIKE $1 OR lower(coalesce(description,'')) LIKE $1
                ORDER BY id DESC LIMIT ${lim(4, "automations")}`,
              [like],
            )
          : none<{ id: number; name: string }>(),
        c.query<{ title: string; kind: string; starts_at: string }>(
          `SELECT title, kind, starts_at FROM calendar_events
            WHERE (lower(title) LIKE $1 OR lower(coalesce(location,'')) LIKE $1) ${eventPriv}
            ORDER BY starts_at DESC LIMIT ${lim(4, "events")}`,
          [like],
        ),
        canTeam
          ? c.query<{ id: number; name: string | null; email: string; role: string }>(
              `SELECT id, name, email, role FROM users
                WHERE active = true AND (lower(coalesce(name,'')) LIKE $1 OR lower(email) LIKE $1)
                ORDER BY name LIMIT ${lim(4, "team")}`,
              [like],
            )
          : none<{ id: number; name: string | null; email: string; role: string }>(),
      ]);

    const groups: SearchGroup[] = [];
    const push = (type: string, items: SearchItem[]) => items.length && groups.push({ type, items });

    push(
      "Contacts",
      contacts.rows.map((r) => ({ kind: "contact", label: r.label, sub: r.sub, href: `/contacts/${encodeURIComponent(r.key)}` })),
    );
    push(
      "Companies",
      companies.rows.map((r) => ({
        kind: "company",
        label: r.label,
        sub: [r.city, r.country].filter(Boolean).join(", ") || null,
        href: `/companies/${encodeURIComponent(r.label)}`,
      })),
    );
    push(
      "Deals",
      dealRows.rows.map((r) => ({ kind: "deal", label: r.label, sub: r.sub, href: `/deals/${r.id}` })),
    );
    push(
      "Products",
      products.rows.map((r) => ({ kind: "product", label: r.label, sub: r.sub, href: `/products/${r.id}` })),
    );
    push(
      "Segments",
      segments.rows.map((r) => ({ kind: "segment", label: r.name, sub: r.category, href: `/segments/${r.id}` })),
    );
    push(
      "Campaigns",
      campaigns.rows.map((r) => ({ kind: "campaign", label: r.name, sub: r.sub, href: `/campaigns/${r.id}` })),
    );
    push(
      "Automations",
      automations.rows.map((r) => ({ kind: "automation", label: r.name, sub: null, href: `/automation/${r.id}` })),
    );
    push(
      "Tasks",
      tasks.rows.map((r) => ({
        kind: "task",
        label: r.title,
        sub: r.status === "open" ? "Open" : r.status,
        href: r.customer_key ? `/contacts/${encodeURIComponent(r.customer_key)}` : "/dashboard",
      })),
    );
    // Notes only surface when they have a page to land on (contact / deal / company).
    const noteItems: SearchItem[] = [];
    for (const r of notes.rows) {
      const href = r.customer_key
        ? `/contacts/${encodeURIComponent(r.customer_key)}`
        : r.entity_type === "deal" && r.entity_id
          ? `/deals/${encodeURIComponent(r.entity_id)}`
          : // Companies is a plugin: off, a note on a company has no page to
            // land on, so it drops out like any note without one.
            r.entity_type === "company" && r.entity_id && companiesOn
            ? `/companies/${encodeURIComponent(r.entity_id)}`
            : null;
      if (href) noteItems.push({ kind: "note", label: r.snippet, sub: "Note", href });
    }
    push("Notes", noteItems);
    push(
      "Conversations",
      convos.rows.map((r) => ({
        kind: "conversation",
        label: r.subject?.trim() || r.snippet,
        sub: r.channel,
        href: r.customer_key ? `/contacts/${encodeURIComponent(r.customer_key)}` : "/inbox",
      })),
    );
    push(
      "Calendar",
      events.rows.map((r) => ({
        kind: "event",
        label: r.title,
        sub: r.starts_at ? new Date(r.starts_at).toISOString().slice(0, 10) : r.kind,
        href: "/calendar",
      })),
    );
    push(
      "Team",
      team.rows.map((r) => ({ kind: "user", label: r.name || r.email, sub: r.role, href: "/settings/users" })),
    );
    // The in-app guides. No SQL and no role gate: the corpus is a module
    // constant, and every article is readable by every role (access limits are
    // badged on the article, not used to hide it). Last, so it never pushes a
    // real record off the list — someone searching a customer name wants the
    // customer. Server-side like every other group, which also keeps the prose
    // out of the client bundle.
    push(
      "Guides",
      searchHelp(q, lim(3, "help")).map((d) => ({ kind: "doc" as const, label: d.title, sub: d.section, href: d.href })),
    );

    return NextResponse.json({ groups });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[api/search] failed:", err);
    return NextResponse.json({ groups: [] });
  }
}
