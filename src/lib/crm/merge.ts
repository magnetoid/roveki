/**
 * Duplicate detection + contact merge (v2 — persistent across syncs).
 *
 * Any contact can now be merged away, including store-sourced (woo) ones. The
 * customer_aliases row this writes is authoritative: the analytics recompute
 * folds every order's email through it (foldedCk in
 * src/lib/analytics/recompute.ts), and the Woo contact upsert resolves through
 * it (src/lib/woo/contacts.ts) — so even though the store mirror keeps
 * re-importing the duplicate identity's orders forever, they are re-attributed
 * to the surviving contact on every rebuild. Unmerging is deleting the alias
 * row: the next recompute splits the metrics again (durable app data that was
 * moved stays on the winner — that part is one-way).
 *
 * The rewrites run sequentially: neither driver path exposes transactions to
 * app code (drizzle-neon-http has none; nothing else in this codebase uses
 * db.transaction), so statements are ordered for safe partial failure —
 * satellite rows move first, the alias is recorded, and the loser's
 * customer_metrics row is deleted last. A mid-way failure leaves both
 * contacts present and the merge re-runnable (every statement is idempotent
 * for a given loser/winner pair).
 */
import { getClient, type SqlClient } from "@/db";
import { audit } from "@/lib/audit";
import { DO_NOT_CONTACT_TAG, EMAIL_UNSUBSCRIBED_TAG } from "@/lib/messaging/consent";
import { backgroundOp } from "@/lib/observability/background-error";
import { runRecompute } from "@/lib/analytics/recompute";

/** The two tags that record an opt-out, lower-cased for comparison. Tags are
 * stored as typed, so a case difference must not let one slip through the
 * copy-don't-move rule below. */
const CONSENT_TAGS_LOWER = [DO_NOT_CONTACT_TAG.toLowerCase(), EMAIL_UNSUBSCRIBED_TAG.toLowerCase()];
import { materializeAll } from "@/lib/segments/service";

/* ------------------------------------------------------------------ */
/* Duplicate detection                                                 */
/* ------------------------------------------------------------------ */

export type DuplicateReason = "phone" | "company" | "name";

export interface DuplicateContact {
  key: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  source: string; // 'woo' | 'manual'
  ordersCount: number;
  totalSpent: string;
  phone: string | null;
  company: string | null;
  /** When the customer's STORE ACCOUNT was created. Null for a guest who has
   * only ever checked out without registering — which is most of them, so the
   * UI falls back to the first order date and says which it is showing. */
  accountCreatedAt: string | Date | null;
  /** First order — the fallback for "how long have we known them". */
  firstOrderAt: string | Date | null;
  lastOrderAt: string | Date | null;
}

export interface DuplicatePair {
  a: DuplicateContact;
  b: DuplicateContact;
  reason: DuplicateReason;
  /** The value the pair matched on (normalized phone / company / full name). */
  matched: string;
}

const MAX_PAIRS = 50;

/** `regexp_replace` expression that strips everything but digits. */
const DIGITS = (col: string) => `regexp_replace(coalesce(${col}, ''), '\\D', '', 'g')`;

interface PairRow {
  a_key: string;
  b_key: string;
  matched: string | null;
}

/**
 * Candidate duplicate pairs: contacts sharing a phone (normalized digits),
 * the same company + last name, or the same first+last name under different
 * emails (keys are emails, so any two distinct keys differ by email).
 * Capped at ~50 pairs.
 */
export async function findDuplicateCandidates(): Promise<DuplicatePair[]> {
  const c = getClient();

  const phoneQ = c.query<PairRow>(
    `select ca.customer_key as a_key, cb.customer_key as b_key,
            ${DIGITS("ca.phone")} as matched
       from customer_contact ca
       join customer_contact cb
         on ca.customer_key < cb.customer_key
        and ${DIGITS("ca.phone")} = ${DIGITS("cb.phone")}
       join customer_metrics ma on ma.customer_key = ca.customer_key
       join customer_metrics mb on mb.customer_key = cb.customer_key
      where length(${DIGITS("ca.phone")}) >= 7
      limit ${MAX_PAIRS}`,
  );

  const companyQ = c.query<PairRow>(
    `select ma.customer_key as a_key, mb.customer_key as b_key,
            trim(ca.company) as matched
       from customer_metrics ma
       join customer_contact ca on ca.customer_key = ma.customer_key
       join customer_contact cb
         on ca.customer_key < cb.customer_key
        and lower(trim(coalesce(ca.company, ''))) = lower(trim(coalesce(cb.company, '')))
       join customer_metrics mb on mb.customer_key = cb.customer_key
      where trim(coalesce(ca.company, '')) <> ''
        and trim(coalesce(ma.last_name, '')) <> ''
        and lower(trim(coalesce(ma.last_name, ''))) = lower(trim(coalesce(mb.last_name, '')))
      limit ${MAX_PAIRS}`,
  );

  const nameQ = c.query<PairRow>(
    `select ma.customer_key as a_key, mb.customer_key as b_key,
            trim(coalesce(ma.first_name, '') || ' ' || coalesce(ma.last_name, '')) as matched
       from customer_metrics ma
       join customer_metrics mb
         on ma.customer_key < mb.customer_key
        and lower(trim(ma.first_name)) = lower(trim(mb.first_name))
        and lower(trim(ma.last_name)) = lower(trim(mb.last_name))
      where trim(coalesce(ma.first_name, '')) <> ''
        and trim(coalesce(ma.last_name, '')) <> ''
      limit ${MAX_PAIRS}`,
  );

  const [phone, company, name] = await Promise.all([phoneQ, companyQ, nameQ]);

  // Dedupe across reasons (strongest signal first: phone > company > name).
  const pairs: Array<{ aKey: string; bKey: string; reason: DuplicateReason; matched: string }> = [];
  const seen = new Set<string>();
  const take = (rows: PairRow[], reason: DuplicateReason) => {
    for (const r of rows) {
      const id = `${r.a_key}\u0000${r.b_key}`;
      if (seen.has(id) || pairs.length >= MAX_PAIRS) continue;
      seen.add(id);
      pairs.push({ aKey: r.a_key, bKey: r.b_key, reason, matched: r.matched ?? "" });
    }
  };
  take(phone.rows, "phone");
  take(company.rows, "company");
  take(name.rows, "name");
  if (!pairs.length) return [];

  // One batched summary lookup for every key involved.
  const keys = [...new Set(pairs.flatMap((p) => [p.aKey, p.bKey]))];
  const placeholders = keys.map((_, i) => `$${i + 1}`).join(", ");
  const { rows: summaries } = await c.query<{
    customer_key: string;
    email: string | null;
    first_name: string | null;
    last_name: string | null;
    source: string;
    orders_count: number;
    total_spent: string;
    phone: string | null;
    company: string | null;
    account_created_at: string | null;
    first_order_at: string | null;
    last_order_at: string | null;
  }>(
    // Dates, so the person deciding which of two records to keep can see which
    // is the older account and which one is still being used — the two things
    // that actually decide it. There is no last-LOGIN anywhere: customers do not
    // sign in to this CRM and WooCommerce's customer record has no such field,
    // so last order is the honest answer to "are they still active".
    //
    // wc.date_created is null for anyone who has only ever checked out as a
    // guest, which is most of them; the UI falls back to first_order_at and
    // labels it, rather than showing a blank or quietly passing one off as the
    // other.
    `select m.customer_key, m.email, m.first_name, m.last_name, m.source,
            m.orders_count, m.total_spent, cc.phone, cc.company,
            wc.date_created as account_created_at,
            m.first_order_at, m.last_order_at
       from customer_metrics m
       left join customer_contact cc on cc.customer_key = m.customer_key
       left join woo_customers wc on wc.email_normalized = m.customer_key
      where m.customer_key in (${placeholders})`,
    keys,
  );
  const byKey = new Map<string, DuplicateContact>(
    summaries.map((s) => [
      s.customer_key,
      {
        key: s.customer_key,
        email: s.email,
        firstName: s.first_name,
        lastName: s.last_name,
        source: s.source,
        ordersCount: Number(s.orders_count) || 0,
        totalSpent: s.total_spent ?? "0",
        phone: s.phone,
        company: s.company,
        accountCreatedAt: s.account_created_at,
        firstOrderAt: s.first_order_at,
        lastOrderAt: s.last_order_at,
      },
    ]),
  );

  return pairs.flatMap((p) => {
    const a = byKey.get(p.aKey);
    const b = byKey.get(p.bKey);
    return a && b ? [{ a, b, reason: p.reason, matched: p.matched }] : [];
  });
}

/* ------------------------------------------------------------------ */
/* Merge                                                               */
/* ------------------------------------------------------------------ */

export class MergeError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "MergeError";
    this.status = status;
  }
}

/** Many-row satellite tables: a plain key UPDATE is safe (no unique index on customer_key). */
const MANY_ROW_TABLES = [
  "messages",
  "notes",
  "tasks",
  "complaints",
  "documents",
  "customer_samples",
  "customer_training",
  "deals",
  "invoices",
  "chat_sessions",
  "tracking_events",
  "push_subscriptions",
  "calendar_events",
  "automation_actions",
  // Each has a nullable text customer_key with only non-unique indexes on it, so
  // a plain key rewrite is safe. Omitting them orphaned call recordings/
  // transcripts, payment links and imported-prospect linkage to the deleted key.
  "calls",
  "payment_links",
  "lead_prospects",
  // Marketing history follows the surviving contact too — leaving these on the
  // dead key would understate the winner's engagement and (worse) let a resend
  // to non-openers target someone who DID open under their other address.
  "email_events",
  "landing_submissions",
  // The store timeline follows the surviving contact for the same reason: left
  // on the dead key, the winner's Customer 360 loses every order event that
  // arrived under their other address, and the automation engine — which enrols
  // from `SELECT DISTINCT customer_key FROM store_events` — keeps seeing an
  // identity the merge was supposed to retire.
  "store_events",
] as const;

/** One-row-per-customer tables: keep the winner's row, fill its NULL fields
 * from the loser, then drop the loser's row (adopting it outright when the
 * winner has none). Values are the data columns eligible for NULL-filling. */
const SINGLE_ROW_TABLES: Record<string, string[]> = {
  customer_contact: [
    "name", "phone", "company", "address1", "address2",
    "city", "state", "postcode", "country", "source_date",
  ],
  customer_profile: ["customer_type", "whatsapp", "account_status_override", "agreed_pricing"],
  customer_ownership: ["assigned_user_id"],
  customer_ai_summary: ["summary", "next_action", "model", "created_by", "created_at"],
};

const countRows = async (c: SqlClient, sql: string, params: unknown[]): Promise<number> =>
  (await c.query(sql, params)).rows.length;

/** Winner-keeps-row / fill-NULLs-from-loser / delete-loser for a 1-row table. */
async function mergeSingleRowTable(
  c: SqlClient,
  table: string,
  cols: string[],
  loser: string,
  winner: string,
): Promise<number> {
  // 1. Winner has a row → fill only its NULL fields from the loser's row.
  await c.query(
    `update ${table} w
        set ${cols.map((col) => `${col} = coalesce(w.${col}, l.${col})`).join(", ")}
       from ${table} l
      where w.customer_key = $1 and l.customer_key = $2`,
    [winner, loser],
  );
  // 2. Winner has no row → adopt the loser's row wholesale.
  const adopted = await countRows(
    c,
    `update ${table} set customer_key = $1
      where customer_key = $2
        and not exists (select 1 from ${table} w where w.customer_key = $1)
      returning 1`,
    [winner, loser],
  );
  // 3. Drop whatever the loser still holds.
  const dropped = await countRows(
    c,
    `delete from ${table} where customer_key = $1 returning 1`,
    [loser],
  );
  return adopted + dropped;
}

export interface MergeResult {
  loserKey: string;
  winnerKey: string;
  /** Rows touched per table (moved, filled-or-adopted, or deduped). */
  moved: Record<string, number>;
}

/**
 * Merge `loserKey` into `winnerKey`: rewrite every satellite row to the
 * winner, record a customer_aliases redirect, delete the loser's
 * customer_metrics row and audit the action. The loser MUST be a manual
 * contact (see header comment).
 */
export async function mergeContacts(
  loserKey: string,
  winnerKey: string,
  userId: number,
): Promise<MergeResult> {
  const loser = (loserKey ?? "").trim().toLowerCase();
  const winner = (winnerKey ?? "").trim().toLowerCase();
  if (!loser || !winner) throw new MergeError("Both a loser and a winner contact are required.");
  if (loser === winner) throw new MergeError("Cannot merge a contact into itself.");

  const c = getClient();
  const { rows: found } = await c.query<{ customer_key: string; source: string }>(
    "select customer_key, source from customer_metrics where customer_key in ($1, $2)",
    [loser, winner],
  );
  const loserRow = found.find((r) => r.customer_key === loser);
  const winnerRow = found.find((r) => r.customer_key === winner);
  if (!loserRow) throw new MergeError(`Contact to merge away not found (${loser}).`, 404);
  if (!winnerRow) throw new MergeError(`Surviving contact not found (${winner}).`, 404);
  // The winner must be a live identity, not one that was itself merged away —
  // otherwise the alias chain would point at a key with no surviving row.
  const { rows: winnerAliased } = await c.query<{ new_key: string }>(
    "select new_key from customer_aliases where old_key = $1",
    [winner],
  );
  if (winnerAliased.length) {
    throw new MergeError(
      `${winner} was already merged into ${winnerAliased[0].new_key} — merge into that contact instead.`,
      409,
    );
  }

  const moved: Record<string, number> = {};

  // Many-row tables: plain key rewrite.
  for (const table of MANY_ROW_TABLES) {
    moved[table] = await countRows(
      c,
      `update ${table} set customer_key = $1 where customer_key = $2 returning 1`,
      [winner, loser],
    );
  }

  // customer_tags: composite PK (customer_key, tag) — move tags the winner
  // doesn't already have, then drop the duplicates.
  //
  // AN OPT-OUT IS COPIED, NEVER MOVED. Every other tag belongs to the surviving
  // contact, but "Do not contact" and "Unsubscribed: email" are a record of
  // something a person did under a particular address, and unmerge resurrects
  // that address: it deletes the alias, the next recompute rebuilds the old
  // key's customer_metrics row, and materializeAll re-admits it to every
  // matching segment. Moving the tag meant it came back with NO consent tags at
  // all, and canContact reads an absent tag as permission — so someone who had
  // unsubscribed became a live recipient again. (The Omnisend mirror row
  // deleted below self-heals within a day via the nightly enrichFromOmnisend
  // pull; an app-native tag opt-out never does.)
  //
  // Leaving the row on the dead key costs nothing while merged — every read
  // path resolves through customer_aliases — and makes unmerge restore the
  // opt-out for free, with no extra state to track.
  await c.query(
    `insert into customer_tags (customer_key, tag, created_by)
     select $1, tag, created_by from customer_tags
      where customer_key = $2 and lower(tag) = any($3)
     on conflict do nothing`,
    [winner, loser, CONSENT_TAGS_LOWER],
  );
  moved.customer_tags = await countRows(
    c,
    `update customer_tags t set customer_key = $1
      where t.customer_key = $2
        and lower(t.tag) <> all($3)
        and not exists (select 1 from customer_tags w where w.customer_key = $1 and w.tag = t.tag)
      returning 1`,
    [winner, loser, CONSENT_TAGS_LOWER],
  );
  await c.query(`delete from customer_tags where customer_key = $1 and lower(tag) <> all($2)`, [
    loser,
    CONSENT_TAGS_LOWER,
  ]);

  // automation_enrollments: unique (automation_id, customer_key) — same pattern.
  moved.automation_enrollments = await countRows(
    c,
    `update automation_enrollments e set customer_key = $1
      where e.customer_key = $2
        and not exists (
          select 1 from automation_enrollments w
           where w.customer_key = $1 and w.automation_id = e.automation_id)
      returning 1`,
    [winner, loser],
  );
  await c.query("delete from automation_enrollments where customer_key = $1", [loser]);

  // campaign_sends: unique (campaign_id, customer_key) — same pattern. Keeps
  // send history (opens/clicks, attribution joins) on the surviving contact.
  moved.campaign_sends = await countRows(
    c,
    `update campaign_sends s set customer_key = $1
      where s.customer_key = $2
        and not exists (
          select 1 from campaign_sends w
           where w.customer_key = $1 and w.campaign_id = s.campaign_id)
      returning 1`,
    [winner, loser],
  );
  await c.query("delete from campaign_sends where customer_key = $1", [loser]);

  // conversation_states / conversation_reads key threads by (kind, ref_key) with
  // ref_key = the customer_key for kind='customer' — outside every customer_key
  // sweep, so a merge used to strand the loser's done/assignee state and per-user
  // read watermarks on the dead key: the merged thread reappeared open,
  // unassigned and unread (audit C1).
  // State fold when both sides have a row: OPEN WINS (a merged contact with an
  // open side must surface as open), winner's assignee kept, else adopted.
  await c.query(
    `update conversation_states w
        set done_at = case when w.done_at is null or l.done_at is null then null
                           else greatest(w.done_at, l.done_at) end,
            assignee_id = coalesce(w.assignee_id, l.assignee_id),
            updated_at = now()
       from conversation_states l
      where w.kind = 'customer' and w.ref_key = $1
        and l.kind = 'customer' and l.ref_key = $2`,
    [winner, loser],
  );
  moved.conversation_states = await countRows(
    c,
    `update conversation_states set ref_key = $1, updated_at = now()
      where kind = 'customer' and ref_key = $2
        and not exists (select 1 from conversation_states w where w.kind = 'customer' and w.ref_key = $1)
      returning 1`,
    [winner, loser],
  );
  await c.query(`delete from conversation_states where kind = 'customer' and ref_key = $1`, [loser]);

  // Read watermarks: where a user has rows for BOTH keys keep the EARLIER one —
  // the merged thread now holds both sides' messages, and the conservative pick
  // can only re-show something already read, never hide an unseen message.
  await c.query(
    `update conversation_reads w
        set last_read_at = least(w.last_read_at, l.last_read_at)
       from conversation_reads l
      where w.kind = 'customer' and w.ref_key = $1
        and l.kind = 'customer' and l.ref_key = $2
        and l.user_id = w.user_id`,
    [winner, loser],
  );
  moved.conversation_reads = await countRows(
    c,
    `update conversation_reads l set ref_key = $1
      where l.kind = 'customer' and l.ref_key = $2
        and not exists (select 1 from conversation_reads w
                         where w.kind = 'customer' and w.ref_key = $1 and w.user_id = l.user_id)
      returning 1`,
    [winner, loser],
  );
  await c.query(`delete from conversation_reads where kind = 'customer' and ref_key = $1`, [loser]);

  // One-row-per-customer tables: winner's row wins, NULLs filled from the loser.
  for (const [table, cols] of Object.entries(SINGLE_ROW_TABLES)) {
    moved[table] = await mergeSingleRowTable(c, table, cols, loser, winner);
  }

  // Segment membership: dynamic-segment rows are rebuilt on evaluation, but a
  // hand-picked LIST (segments.mode='manual') would silently lose the contact —
  // move those memberships to the winner first, then drop the rest.
  moved.segment_members = await countRows(
    c,
    `update segment_members sm set customer_key = $1
      where sm.customer_key = $2
        and sm.segment_id in (select id from segments where mode = 'manual')
        and not exists (
          select 1 from segment_members w
           where w.customer_key = $1 and w.segment_id = sm.segment_id)
      returning 1`,
    [winner, loser],
  );
  await c.query("delete from segment_members where customer_key = $1", [loser]);

  // Omnisend push tracking (PK segment_id, customer_key): transient re-push
  // state — drop the loser's rows so nothing points at the deleted key.
  await c.query("delete from omnisend_push_state where customer_key = $1", [loser]);

  // Omnisend contact cache (PK = email/customer_key) holds consent state, so this
  // must never weaken consent. Adopt the loser's row if the winner has none
  // (preserves the loser's status); otherwise, before dropping the loser, carry
  // any loser unsubscribe onto the surviving row so an opt-out can't be lost.
  // Read the loser's opt-out BEFORE the adoption update below moves or deletes
  // its row, so the durable tag can be written from it afterwards.
  const loserUnsub = (
    await c.query(
      `select 1 from omnisend_contacts
        where customer_key = $1 and (status = 'unsubscribed' or email_status = 'unsubscribed')`,
      [loser],
    )
  ).rows.length > 0;

  await c.query(
    `update omnisend_contacts set customer_key = $1
      where customer_key = $2
        and not exists (select 1 from omnisend_contacts w where w.customer_key = $1)`,
    [winner, loser],
  );
  await c.query(
    `update omnisend_contacts w set status = 'unsubscribed'
       from omnisend_contacts l
      where w.customer_key = $1 and l.customer_key = $2
        and (l.status = 'unsubscribed' or l.email_status = 'unsubscribed')
        and coalesce(w.status, '') <> 'unsubscribed'`,
    [winner, loser],
  );
  await c.query("delete from omnisend_contacts where customer_key = $1", [loser]);

  // AND write the app-native tag, because the mirror above does not survive.
  //
  // An unsubscribe made inside an Omnisend campaign lives ONLY in that mirror.
  // Carrying it onto the winner's row looks sufficient and is not: the mirror is
  // refreshed from Omnisend by customer_key, and the winner's ADDRESS is still
  // subscribed there — the opt-out was recorded against the address that just
  // stopped existing here. So within the 6h staleness window `canContact` itself
  // calls refreshOmnisendStatus() and overwrites the carried 'unsubscribed' with
  // 'subscribed', and the next campaign delivers to someone who opted out.
  //
  // The tag is ours. Nothing in the Omnisend pull touches customer_tags, and
  // canContact checks the tag before it consults the mirror.
  if (loserUnsub) {
    await c.query(
      `insert into customer_tags (customer_key, tag, created_by) values ($1, $2, null)
       on conflict do nothing`,
      [winner, EMAIL_UNSUBSCRIBED_TAG],
    );
  }

  // Flatten alias chains (anything previously merged into the loser now points at the winner)
  // and record this merge.
  await c.query("update customer_aliases set new_key = $1 where new_key = $2", [winner, loser]);
  await c.query(
    `insert into customer_aliases (old_key, new_key, merged_by, merged_at)
     values ($1, $2, $3, now())
     on conflict (old_key) do update
       set new_key = excluded.new_key, merged_by = excluded.merged_by, merged_at = now()`,
    [loser, winner, userId],
  );

  // Finally remove the loser's identity row.
  await c.query("delete from customer_metrics where customer_key = $1", [loser]);

  await audit({
    userId,
    action: "contact.merge",
    entity: "customer",
    entityId: winner,
    detail: { loserKey: loser, winnerKey: winner, moved },
  });

  // Fold the loser's orders into the winner's metrics NOW rather than waiting
  // for the nightly/sync recompute. Best-effort: it skips itself if a sync or
  // another recompute holds the lock, and the merge is already durable — the
  // alias row guarantees the next scheduled recompute folds it regardless.
  // …and re-materialize segments from those fresh metrics. Membership is derived
  // from customer_metrics, so a recompute alone left every segment still listing
  // the merged-away key (and missing the survivor whose totals just changed) —
  // an audience the next Omnisend push would have acted on.
  await backgroundOp("merge.recompute", async () => {
    const res = await runRecompute({ trigger: "manual" });
    if (res.status === "success") await materializeAll();
    return res;
  });

  return { loserKey: loser, winnerKey: winner, moved };
}

/** If `key` was merged away, the surviving key it now lives under (else null). */
export async function resolveCustomerAlias(key: string): Promise<string | null> {
  const k = (key ?? "").trim().toLowerCase();
  if (!k) return null;
  const { rows } = await getClient().query<{ new_key: string }>(
    "select new_key from customer_aliases where old_key = $1",
    [k],
  );
  return rows[0]?.new_key ?? null;
}

export interface MergedIdentity {
  oldKey: string;
  mergedAt: Date | null;
  mergedByName: string | null;
}

export interface MergeRecord {
  oldKey: string;
  newKey: string;
  winnerName: string | null;
  mergedAt: Date | null;
  mergedByName: string | null;
}

/** Every recorded merge, newest first — the Deduplication page's persistent
 * "Merged customers" register. */
export async function listMerges(limit = 200): Promise<MergeRecord[]> {
  const { rows } = await getClient().query<{
    old_key: string;
    new_key: string;
    winner_name: string | null;
    merged_at: Date | null;
    merged_by_name: string | null;
  }>(
    `select a.old_key, a.new_key,
            nullif(trim(coalesce(m.first_name, '') || ' ' || coalesce(m.last_name, '')), '') as winner_name,
            a.merged_at, u.name as merged_by_name
       from customer_aliases a
       left join customer_metrics m on m.customer_key = a.new_key
       left join users u on u.id = a.merged_by
      order by a.merged_at desc nulls last
      limit $1`,
    [limit],
  );
  return rows.map((r) => ({
    oldKey: r.old_key,
    newKey: r.new_key,
    winnerName: r.winner_name,
    mergedAt: r.merged_at,
    mergedByName: r.merged_by_name,
  }));
}

/**
 * Undo a merge: delete the alias row and rebuild metrics — the identities'
 * orders split apart again on the recompute this triggers. ONE-WAY CAVEAT:
 * durable app data (messages, notes, tasks, deals, …) that the merge moved
 * stays on the winner; only store-derived data and future activity separate.
 */
export async function unmergeContact(oldKey: string, userId: number): Promise<void> {
  const k = (oldKey ?? "").trim().toLowerCase();
  if (!k) throw new MergeError("A merged key is required.");
  const c = getClient();
  const { rows } = await c.query<{ new_key: string }>(
    "delete from customer_aliases where old_key = $1 returning new_key",
    [k],
  );
  if (!rows.length) throw new MergeError(`No merge recorded for ${k}.`, 404);
  await audit({
    userId,
    action: "contact.unmerge",
    entity: "customer",
    entityId: k,
    detail: { oldKey: k, winnerKey: rows[0].new_key },
  });
  // Same reason as merge: splitting the metrics again changes who matches what,
  // so segment membership has to be rebuilt from the new metrics.
  await backgroundOp("unmerge.recompute", async () => {
    const res = await runRecompute({ trigger: "manual" });
    if (res.status === "success") await materializeAll();
    return res;
  });
}

/** The identities that were merged INTO this contact (for the 360 banner). */
export async function listMergedIdentities(winnerKey: string): Promise<MergedIdentity[]> {
  const { rows } = await getClient().query<{ old_key: string; merged_at: Date | null; merged_by_name: string | null }>(
    `select a.old_key, a.merged_at, u.name as merged_by_name
       from customer_aliases a
       left join users u on u.id = a.merged_by
      where a.new_key = $1
      order by a.merged_at desc nulls last`,
    [winnerKey],
  );
  return rows.map((r) => ({ oldKey: r.old_key, mergedAt: r.merged_at, mergedByName: r.merged_by_name }));
}
