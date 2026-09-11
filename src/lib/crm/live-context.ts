/**
 * The Live board's snapshot — presence, plus the CRM context that turns "someone
 * is on /cart" into a reason to pick up the phone.
 *
 * `listPresence()` knows six things about a visitor (key, email, name, page,
 * title, heartbeat). That is enough to list who is online and nothing like
 * enough to decide who to call, which is the whole job of this screen. So this
 * module joins presence to the CRM once — reorder status, open deal, open chat,
 * phone, and how this visit is going — and hands the route a finished, ordered
 * board.
 *
 * Read-only: presence is read from Redis, everything else from our own Postgres.
 * Nothing here touches WooCommerce or Omnisend (charter), and nothing is written
 * anywhere as a side effect of rendering the board.
 *
 * Cost discipline: this runs on a 10-second poll for every open Live tab, so
 * every lookup is ONE round trip keyed by an array — never a query per visitor.
 * With nobody identified on the store, it runs no queries at all.
 */
import { getClient } from "@/db";
import { isPluginEnabled } from "@/lib/plugins";
import { redisConfigured } from "@/lib/redis";
import { listPresence, PRESENCE_TTL_SECONDS, type Presence } from "@/lib/runtime/presence";
import { hasTrackingSnippetTraffic } from "@/lib/crm/tracking";
import { DEAL_STAGES, DEAL_TERMINAL } from "@/lib/crm/constants";
import {
  bucketPaths,
  cartClicksClause,
  lastViewedClause,
  onSiteClause,
  visitClause,
  type PathBucket,
} from "@/lib/analytics/live-copy";
import type { Tone } from "@/components/briefing/tone";

/** Stages that mean a quote is sitting with the customer, unanswered. */
const QUOTE_STAGES = new Set(["quote_sent", "awaiting"]);
const STAGE_LABEL = new Map(DEAL_STAGES.map((s) => [s.value as string, s.label]));

export interface LiveBadge {
  key: string;
  tone: Tone;
  label: string;
  /** ADR 0011 — the badge explains itself on hover instead of adding a line. */
  why: string;
}

export interface LiveAction {
  label: string;
  href: string;
  why: string;
  /** `tel:` needs a plain anchor; an app route gets next/link. */
  external?: boolean;
}

export interface LiveVisitorView {
  /** Stable list key. The customer key when matched, else the display name. */
  id: string;
  name: string;
  /** Their 360, when we matched them to a contact. */
  href: string | null;
  badges: LiveBadge[];
  /** `location.pathname` from their last heartbeat. */
  page: string | null;
  /** Optional context clauses, already worded; absent data yields no clause. */
  clauses: string[];
  /** Server-measured age of their last heartbeat, in ms. */
  seenAgoMs: number;
  action: LiveAction | null;
  /** The single strongest reason to act, lifted to the top of the list. */
  highlight: boolean;
}

export interface LiveSnapshot {
  identified: LiveVisitorView[];
  anonymous: {
    count: number;
    buckets: PathBucket[];
    /** Every anonymous visitor's page, folded by path — the rollup replaces a
     *  row each, so the detail has to survive somewhere. No visitor ids. */
    pages: { path: string; count: number }[];
  };
  counts: { total: number; identified: number; anonymous: number };
  /** Age of the freshest heartbeat on the board, in ms. Null when nobody is on. */
  lastEventAgoMs: number | null;
  health: {
    snippetActive: boolean;
    /** False when presence is a per-instance Map rather than Redis. */
    presenceShared: boolean;
    ttlSeconds: number;
  };
}

/* ------------------------------------------------------------------ lookups --- */

interface ContactRow {
  customer_key: string;
  email: string | null;
  first_name: string | null;
  last_name: string | null;
  reorder_status: string | null;
  days_until_due: number | string | null;
  median_interpurchase_days: number | string | null;
  lifecycle_stage: string | null;
  company: string | null;
  phone: string | null;
}

interface SessionRow {
  customer_key: string;
  visits7: number | string | null;
  cart_clicks: number | string | null;
  last_product: string | null;
}

const num = (v: number | string | null | undefined): number | null => {
  if (v == null) return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

/** customer_metrics + customer_contact in one round trip, keyed by the emails
 *  the heartbeats carried. */
async function contactsByEmail(emails: string[]): Promise<Map<string, ContactRow>> {
  const out = new Map<string, ContactRow>();
  if (emails.length === 0) return out;
  const { rows } = await getClient().query<ContactRow>(
    `select m.customer_key, lower(m.email) as email, m.first_name, m.last_name,
            m.reorder_status, m.days_until_due, m.median_interpurchase_days, m.lifecycle_stage,
            c.company, c.phone
       from customer_metrics m
       left join customer_contact c on c.customer_key = m.customer_key
      where lower(m.email) = any($1::text[])`,
    [emails],
  );
  for (const r of rows) if (r.email) out.set(r.email, r);
  return out;
}

/** The freshest open deal per contact. */
async function openDeals(keys: string[]): Promise<Map<string, { stage: string; title: string }>> {
  const out = new Map<string, { stage: string; title: string }>();
  if (keys.length === 0) return out;
  const { rows } = await getClient().query<{ customer_key: string; stage: string; title: string }>(
    `select customer_key, stage, title
       from deals
      where customer_key = any($1::text[])
        and not (stage = any($2::text[]))
      order by updated_at desc nulls last`,
    [keys, [...DEAL_TERMINAL]],
  );
  for (const r of rows) if (!out.has(r.customer_key)) out.set(r.customer_key, { stage: r.stage, title: r.title });
  return out;
}

/** The most recent OPEN chat per contact, matched on either the linked customer
 *  or the email the visitor gave the widget. */
async function openChats(keys: string[], emails: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (keys.length === 0 && emails.length === 0) return out;
  const { rows } = await getClient().query<{ id: number; customer_key: string | null; email: string | null }>(
    `select id, customer_key, lower(visitor_email) as email
       from chat_sessions
      where status = 'open'
        and (customer_key = any($1::text[]) or lower(visitor_email) = any($2::text[]))
      order by last_message_at desc nulls last`,
    [keys, emails],
  );
  for (const r of rows) {
    for (const k of [r.customer_key, r.email]) if (k && !out.has(k)) out.set(k, r.id);
  }
  return out;
}

/**
 * How this week's browsing is going, per identified contact: how many visits
 * (gap-delimited sessions) in the last seven days, and — within the visit
 * they're in right now — what they clicked and what they last looked at.
 *
 * One query, one pass: a window function marks session boundaries, the sessions
 * are counted, and the highest-numbered session is the current one.
 */
async function sessionFacts(keys: string[]): Promise<Map<string, SessionRow>> {
  const out = new Map<string, SessionRow>();
  if (keys.length === 0) return out;
  const { rows } = await getClient().query<SessionRow>(
    `with ev as (
       select customer_key, created_at, type, name,
              lag(created_at) over (partition by customer_key order by created_at) as prev
         from tracking_events
        where customer_key = any($1::text[])
          and created_at >= now() - interval '7 days'
     ),
     marked as (
       select customer_key, created_at, type, name,
              sum(case when prev is null or created_at - prev > interval '30 minutes' then 1 else 0 end)
                over (partition by customer_key order by created_at rows between unbounded preceding and current row)
                as sess
         from ev
     ),
     visits as (
       select customer_key, max(sess)::int as visits7 from marked group by customer_key
     ),
     current_visit as (
       select m.customer_key,
              count(*) filter (where m.type = 'add_to_cart')::int as cart_clicks,
              (array_agg(m.name order by m.created_at desc)
                 filter (where m.type = 'product_view' and m.name is not null))[1] as last_product
         from marked m
         join visits v on v.customer_key = m.customer_key and m.sess = v.visits7
        group by m.customer_key
     )
     select v.customer_key, v.visits7, c.cart_clicks, c.last_product
       from visits v
       left join current_visit c on c.customer_key = v.customer_key`,
    [keys],
  );
  for (const r of rows) out.set(r.customer_key, r);
  return out;
}

/* ------------------------------------------------------------------ badges --- */

/** Reorder pressure, in the shared tone vocabulary, with the cycle it rests on
 *  spelled out so the badge is checkable rather than assertive. */
function reorderBadge(c: ContactRow): { badge: LiveBadge; rank: number } | null {
  const due = num(c.days_until_due);
  const median = num(c.median_interpurchase_days);
  const cycle = median != null ? `Their median reorder cycle is ${Math.round(median)} days` : "They have no settled reorder cycle yet";
  if (c.reorder_status === "overdue") {
    const past = due != null ? `${Math.abs(Math.round(due))} days past it` : "and they are past it";
    return {
      rank: 3,
      badge: {
        key: "reorder",
        tone: "risk",
        label: "Reorder overdue",
        why: `${cycle} and they are ${past}.`,
      },
    };
  }
  if (c.reorder_status === "due_soon") {
    const inDays = due != null ? `due in ${Math.max(0, Math.round(due))} days` : "due shortly";
    return { rank: 2, badge: { key: "reorder", tone: "warn", label: "Reorder due", why: `${cycle}; they are ${inDays}.` } };
  }
  return null;
}

function dealBadge(deal: { stage: string; title: string } | undefined): { badge: LiveBadge; rank: number } | null {
  if (!deal) return null;
  const label = STAGE_LABEL.get(deal.stage) ?? deal.stage;
  if (QUOTE_STAGES.has(deal.stage)) {
    return {
      rank: 2,
      badge: { key: "deal", tone: "neutral", label: "Quote open", why: `Deal “${deal.title}” is at ${label}.` },
    };
  }
  return {
    rank: 1,
    badge: { key: "deal", tone: "neutral", label: "Deal open", why: `Deal “${deal.title}” is at ${label}.` },
  };
}

function lifecycleBadge(stage: string | null): { badge: LiveBadge; rank: number } | null {
  // "New lead today" is not derivable — nothing here knows when a lead was
  // created — so the badge says what the recompute actually labelled them.
  if (stage === "New") {
    return { rank: 0, badge: { key: "life", tone: "info", label: "New customer", why: "Their lifecycle stage is New at the last recompute." } };
  }
  if (stage === "At-Risk") {
    return { rank: 1, badge: { key: "life", tone: "warn", label: "At risk", why: "Their lifecycle stage is At-Risk at the last recompute." } };
  }
  if (stage === "Lapsed" || stage === "Churned") {
    return { rank: 1, badge: { key: "life", tone: "warn", label: stage, why: `Their lifecycle stage is ${stage} at the last recompute.` } };
  }
  return null;
}

/* ---------------------------------------------------------------- snapshot --- */

/** Display name: the clinic if we know it, then the person, then whatever the
 *  storefront told us about them. Never a bare "Anonymous" for someone who has
 *  actually identified themselves. */
function displayName(p: Presence, c: ContactRow | undefined): string {
  const person = [c?.first_name, c?.last_name].filter(Boolean).join(" ").trim();
  return c?.company?.trim() || person || p.name?.trim() || p.email || "Identified visitor";
}

/**
 * Build the whole board. `now` is a parameter so a caller can render a snapshot
 * and its ages from one instant rather than drifting across awaits.
 */
export async function liveSnapshot(now = Date.now()): Promise<LiveSnapshot> {
  const online = await listPresence();
  const identifiedPresence = online.filter((p) => !p.anon && p.email);
  const anonPresence = online.filter((p) => p.anon || !p.email);

  const emails = [...new Set(identifiedPresence.map((p) => p.email!.toLowerCase()))];
  const [contacts, snippetActive] = await Promise.all([contactsByEmail(emails), hasTrackingSnippetTraffic()]);

  const keys = [...new Set([...contacts.values()].map((c) => c.customer_key))];
  const [dealsOn, chatOn] = await Promise.all([isPluginEnabled("deals"), isPluginEnabled("livechat")]);
  const [deals, chats, sessions] = await Promise.all([
    dealsOn ? openDeals(keys) : Promise.resolve(new Map<string, { stage: string; title: string }>()),
    chatOn ? openChats(keys, emails) : Promise.resolve(new Map<string, number>()),
    sessionFacts(keys),
  ]);

  const ranked = identifiedPresence.map((p) => {
    const email = p.email!.toLowerCase();
    const c = contacts.get(email);
    const key = c?.customer_key ?? null;
    const deal = key ? deals.get(key) : undefined;
    const sess = key ? sessions.get(key) : undefined;

    const reorder = c ? reorderBadge(c) : null;
    const dealB = dealBadge(deal);
    const lifeB = lifecycleBadge(c?.lifecycle_stage ?? null);
    // Reorder first, then the commercial state — at most two, because a row
    // wearing four badges has stopped ranking anything.
    const badges = [reorder, dealB, lifeB].filter((b): b is { badge: LiveBadge; rank: number } => b != null);
    const rank = badges.reduce((a, b) => Math.max(a, b.rank), 0);

    const clauses = [
      visitClause(num(sess?.visits7 ?? null)),
      onSiteClause(p.firstAt != null ? Math.max(0, p.at - p.firstAt) : null),
      cartClicksClause(num(sess?.cart_clicks ?? null)) ?? lastViewedClause(sess?.last_product ?? null),
    ].filter((s): s is string => Boolean(s));

    const chatId = key ? chats.get(key) ?? chats.get(email) : chats.get(email);
    const phone = c?.phone?.trim() || null;
    const action: LiveAction | null = chatId
      ? { label: "Open chat", href: `/chat/${chatId}`, why: "They have an open live-chat session — answer it there." }
      : phone
        ? {
            label: "Call",
            href: `tel:${phone.replace(/[^\d+]/g, "")}`,
            why: `Dials ${phone}, the billing number on their last order.`,
            external: true,
          }
        : key
          ? { label: "Open 360", href: `/contacts/${encodeURIComponent(key)}`, why: "Their full CRM record." }
          : null;

    const view: LiveVisitorView = {
      id: key ?? email,
      name: displayName(p, c),
      href: key ? `/contacts/${encodeURIComponent(key)}` : null,
      badges: badges.slice(0, 2).map((b) => b.badge),
      page: p.page ?? null,
      clauses,
      seenAgoMs: Math.max(0, now - p.at),
      action,
      highlight: false,
    };
    return { view, rank, at: p.at };
  });

  // Strongest reason first, then most recently active — the caption on the
  // panel says exactly this, because an order nobody can explain is noise.
  ranked.sort((a, b) => b.rank - a.rank || b.at - a.at);
  if (ranked.length > 0 && ranked[0].rank > 0) ranked[0].view.highlight = true;

  const anonPaths = anonPresence.map((p) => p.page ?? null);
  const pageCounts = new Map<string, number>();
  for (const p of anonPaths) {
    const path = (p ?? "").trim() || "(unknown page)";
    pageCounts.set(path, (pageCounts.get(path) ?? 0) + 1);
  }

  const lastAt = online.reduce<number | null>((a, p) => (a == null || p.at > a ? p.at : a), null);

  return {
    identified: ranked.map((r) => r.view),
    anonymous: {
      count: anonPresence.length,
      buckets: bucketPaths(anonPaths),
      pages: [...pageCounts.entries()]
        .map(([path, count]) => ({ path, count }))
        .sort((a, b) => b.count - a.count || a.path.localeCompare(b.path)),
    },
    counts: { total: online.length, identified: identifiedPresence.length, anonymous: anonPresence.length },
    lastEventAgoMs: lastAt == null ? null : Math.max(0, now - lastAt),
    health: { snippetActive, presenceShared: redisConfigured(), ttlSeconds: PRESENCE_TTL_SECONDS },
  };
}
