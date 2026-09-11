/**
 * The two contact lookups that people type into all day: the ⌘K palette's
 * Contacts group, and the customer picker on "Create new order".
 *
 * They live here rather than inline in their route handlers so they can be
 * tested. A route test would have to stand up a session, and `requireUser` goes
 * through `getCurrentUser` → `await cookies()` from `next/headers`, which has no
 * request scope under `node:test`. Nothing in this repo mocks that — the two
 * existing route tests cover unauthenticated endpoints, and the auth-matrix
 * tests are deliberately static source scans for exactly this reason. So the SQL
 * comes out and the guard stays in the route.
 *
 * ## Why these are a UNION and not the obvious OR
 *
 * Both used to read `FROM customer_metrics m LEFT JOIN customer_contact cc …
 * WHERE <m predicates> OR <cc predicates>`. Postgres cannot push a disjunction
 * through a join: it has to form the join first and then filter, so the plan is
 * a hash join over a sequential scan of BOTH tables, every keystroke, and no
 * index on either table can ever be used. Confining each half of the OR to its
 * own table lets the planner use per-table indexes and combine them.
 *
 * The `UNION` is DISTINCT on purpose and must stay that way. A contact matching
 * on both sides — say the search term appears in their email AND in their
 * company — comes back from both arms, and `UNION ALL` would emit them twice
 * and burn two of the handful of result slots. (The `/orders` filter in
 * `orders.ts` uses `UNION ALL` for the opposite and equally deliberate reason:
 * there the arms feed an `IN (…)`, which is a semi-join and cannot duplicate.)
 *
 * The outer join back to `customer_metrics` is INNER. That is what preserves the
 * old behaviour of a contact having to exist as a customer: a `customer_contact`
 * row with no `customer_metrics` row never appeared before, because
 * `customer_metrics` was the driving table, and it must not start appearing now.
 */
import { getClient } from "@/db";

export interface PaletteContact {
  key: string;
  label: string;
  sub: string | null;
}

/** Digits only, so a typed number matches however the store stored it. */
export function digitsOnly(s: string): string {
  return s.replace(/\D/g, "");
}

/**
 * Escape LIKE metacharacters so a query containing % or _ matches literally.
 * The query is parameterized, so this is about correct results, not injection —
 * without it, typing "%" matches the entire customer base.
 */
export function escapeLike(q: string): string {
  return q.replace(/[\\%_]/g, (m) => `\\${m}`);
}

/**
 * ⌘K palette, Contacts group. Matches on email, name, customer key, phone and
 * company; ranked by spend so the most valuable match is first.
 *
 * `limit` is interpolated (Postgres will not take a parameter in LIMIT here
 * alongside the rest of this shape), so it is clamped to a small integer range
 * first — the caller derives it from a whitelisted `scope`, but that is one
 * refactor away from being user input.
 */
export async function searchContactsForPalette(like: string, limit: number): Promise<PaletteContact[]> {
  const n = Math.min(Math.max(Math.trunc(Number(limit)) || 6, 1), 20);
  const { rows } = await getClient().query<PaletteContact>(
    `SELECT m.customer_key AS key,
            coalesce(nullif(trim(coalesce(m.first_name,'')||' '||coalesce(m.last_name,'')),''), m.email, m.customer_key) AS label,
            coalesce(m.email, cc.phone) AS sub
       FROM (
              SELECT customer_key FROM customer_metrics
               WHERE lower(email) LIKE $1
                  OR lower(coalesce(first_name,'')||' '||coalesce(last_name,'')) LIKE $1
                  OR lower(customer_key) LIKE $1
              UNION
              SELECT customer_key FROM customer_contact
               WHERE (phone IS NOT NULL AND phone LIKE $1)
                  OR (company IS NOT NULL AND lower(company) LIKE $1)
            ) hit
       JOIN customer_metrics m ON m.customer_key = hit.customer_key
       LEFT JOIN customer_contact cc ON cc.customer_key = m.customer_key
      -- total_spent is NOT NULL DEFAULT 0, so NULLS LAST would be a no-op; it is
      -- left off so the ordering can be answered by the plain btree on the column.
      -- customer_key breaks ties, which are guaranteed (every manually-added
      -- contact sits at 0.00) and would otherwise make the LIMIT pick arbitrarily.
      ORDER BY m.total_spent DESC, m.customer_key
      LIMIT ${n}`,
    [like],
  );
  return rows;
}

export interface PickerCustomer {
  customerKey: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  company: string | null;
  /** New / Active / At-Risk / Lapsed / Churned — null until the first recompute
   *  labels them. Widening this type is additive on purpose: the same function
   *  feeds the "Create new order" picker, which reads only what it needs. */
  lifecycleStage: string | null;
}

/**
 * Find a customer to start an order (or a conversation) for.
 *
 * Matches on email, name, COMPANY and PHONE. The last two matter because of who
 * is actually on the phone: a B2B caller announces themselves as "Sarah from
 * Bright Skin Clinic", and an inbound call arrives as a number, not an address.
 * Searching those by hand meant leaving the call to go and look.
 *
 * Phone is compared digits-only. Stores hold the same number as "07700 900123",
 * "+44 7700 900123" and "(07700) 900123"; a literal LIKE finds none of them from
 * what a rep types. The suffix match is deliberate — it makes a national number
 * find its international twin.
 *
 * Note there is deliberately NO `customer_key` term here, unlike the palette:
 * this list is for picking a person, and a raw key match is noise at the till.
 */
export async function searchCustomersForPicker(q: string): Promise<PickerCustomer[]> {
  const term = q.trim().toLowerCase();
  if (term.length < 2) return [];
  const like = `%${escapeLike(term)}%`;
  // Only treat it as a phone search with enough digits to be discriminating —
  // "20" would otherwise match half the customer base through a house number.
  const phone = digitsOnly(term);
  const phoneTerm = phone.length >= 5 ? `%${phone}` : null;

  const { rows } = await getClient().query<PickerCustomer>(
    // lifecycle_stage is selected from the OUTER customer_metrics join only —
    // never inside either UNION arm. The arms exist to keep each half of the
    // predicate confined to one table so its indexes can be used; adding a
    // column from `m` into an arm would reintroduce the join the rewrite
    // removed, and the trigram index on lower(company) would stop being
    // considered (verified: it plans as a Seq Scan) on every keystroke.
    `select m.customer_key as "customerKey",
            coalesce(nullif(trim(coalesce(m.first_name,'') || ' ' || coalesce(m.last_name,'')), ''), m.email) as name,
            m.email, c.phone, c.company, m.lifecycle_stage as "lifecycleStage"
       from (
              select customer_key from customer_metrics
               where lower(email) like $1 escape '\\'
                  or lower(coalesce(first_name,'') || ' ' || coalesce(last_name,'')) like $1 escape '\\'
              union
              select customer_key from customer_contact
               -- Written as "company is not null and lower(company)", NOT as
               -- lower(coalesce(company,'')):
               -- Postgres matches an expression index by the shape of the parsed
               -- expression, so wrapping the column in coalesce() makes it a
               -- different expression and the trigram index on lower(company) is
               -- never considered — verified, it plans as a Seq Scan. The two forms
               -- are equivalent here because the pattern always has characters in
               -- it, and '' can only ever match '%%'.
               where company is not null and lower(company) like $1 escape '\\'
                  or ($2::text is not null and phone is not null
                      and regexp_replace(coalesce(phone,''), '\\D', '', 'g') like $2)
            ) hit
       join customer_metrics m on m.customer_key = hit.customer_key
       left join customer_contact c on c.customer_key = m.customer_key
      order by m.total_spent desc, m.customer_key
      limit 8`,
    [like, phoneTerm],
  );
  return rows;
}
