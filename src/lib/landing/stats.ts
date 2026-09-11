/**
 * Landing-page LEAD ANALYTICS — the numbers behind /landing-pages/[id].
 *
 * Why this exists alongside `store.ts`: every figure on the detail screen is
 * counted from `landing_submissions` rows rather than read off
 * `landing_pages.submission_count`. That counter is incremented in step 7 of
 * `processLandingSubmission()` inside its own try/catch (deliberately, so a
 * counter hiccup can never lose a lead), which means it can legitimately sit
 * BELOW the true row count. A screen that reports "86 leads" above a table of
 * 87 rows is worse than one that runs a count(*). Nothing here writes the
 * counter back to reconcile it — this is a read path, and a render that mutates
 * is a charter violation.
 *
 * Raw SQL via getClient() for the aggregation (ADR 0024), same as pulse.ts and
 * briefing.ts. `await getDb()` first only to await the PGlite ready promise.
 *
 * NEW-TO-THE-CRM, stated once so the copy module and the row chips agree:
 * a submission counts as "new to the CRM" when, at the instant it arrived, the
 * CRM held no earlier trace of that email — no WooCommerce order dated before
 * it, and no earlier landing submission from the same address. This is a
 * DERIVATION, not stored truth: `upsertContactFromLead()` returns a `created`
 * flag and `submit.ts` discards it. Two known misclassifications follow from
 * that, and neither is worth faking around:
 *   - a Woo order that syncs in later but is dated earlier flips a lead from
 *     "new" to "existing" retroactively (the honest answer, just late);
 *   - a contact typed in by hand through the manual importer leaves no order
 *     and no submission, so a later lead from that address still reads "new".
 * The durable fix is a `contact_created boolean` column on landing_submissions
 * written from that discarded flag; until then this is the closest honest
 * approximation, and `landing-copy.test.ts` pins the wording it produces.
 */
import { getClient, getDb } from "@/db";

/** The email a submission is keyed by: the resolved contact key when the
 *  upsert succeeded, else the address as typed, normalized the same way. */
const KEY_EXPR = `coalesce(nullif(lower(btrim(s.customer_key)), ''), lower(btrim(s.email)))`;

/** True when nothing in the CRM predates this submission for the same email. */
const IS_NEW_EXPR = `
  NOT EXISTS (
    SELECT 1 FROM woo_orders o
     WHERE o.email_normalized = s.k
       AND o.date_created < s.created_at
  )
  AND NOT EXISTS (
    SELECT 1 FROM landing_submissions p
     WHERE coalesce(nullif(lower(btrim(p.customer_key)), ''), lower(btrim(p.email))) = s.k
       AND (p.created_at < s.created_at OR (p.created_at = s.created_at AND p.id < s.id))
  )`;

const num = (v: unknown): number => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : 0;
  return Number.isFinite(n) ? n : 0;
};

export interface LandingPageStats {
  /** Rows in landing_submissions for this page — the real lead count. */
  leads: number;
  /** Of those, the ones that ticked the consent box. */
  consent: number;
  /** Of those, the ones with no earlier trace in the CRM (see the note above). */
  newContacts: number;
  /** Of those, the ones whose contact upsert never resolved a customer key —
   *  today an invisible failure: no tag applied, no automation enrolled. */
  unlinked: number;
}

export async function landingPageStats(pageId: number): Promise<LandingPageStats> {
  await getDb();
  const { rows } = await getClient().query<{
    leads: number | string;
    consent: number | string;
    newContacts: number | string;
    unlinked: number | string;
  }>(
    `WITH s AS (
       SELECT id, created_at, consent_given, customer_key, ${KEY_EXPR} AS k
         FROM landing_submissions s
        WHERE page_id = $1
     )
     SELECT count(*)::int                                          AS leads,
            count(*) FILTER (WHERE consent_given)::int             AS consent,
            count(*) FILTER (WHERE customer_key IS NULL)::int      AS unlinked,
            count(*) FILTER (WHERE ${IS_NEW_EXPR})::int            AS "newContacts"
       FROM s`,
    [pageId],
  );
  const r = rows[0];
  return {
    leads: num(r?.leads),
    consent: num(r?.consent),
    newContacts: num(r?.newContacts),
    unlinked: num(r?.unlinked),
  };
}

export interface LandingBenchmark {
  /** Median conversion (0–1) across published pages that have views, or null
   *  when no published page has a view to divide by. */
  medianRate: number | null;
  /** How many pages the median is drawn from. Below 2 there is no comparison
   *  to make — a page cannot be above its own median. */
  pages: number;
}

/**
 * The cross-page median conversion. Computed from counted submissions, not from
 * `submission_count`, so a page's own rate and the median it is compared
 * against are the same arithmetic.
 */
export async function landingConversionBenchmark(): Promise<LandingBenchmark> {
  await getDb();
  const { rows } = await getClient().query<{ median: number | string | null; pages: number | string }>(
    `SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY r.rate) AS median,
            count(*)::int                                       AS pages
       FROM (
         SELECT (SELECT count(*) FROM landing_submissions ls WHERE ls.page_id = p.id)::float8
                  / p.view_count::float8 AS rate
           FROM landing_pages p
          WHERE p.status = 'published' AND p.view_count > 0
       ) r`,
  );
  const r = rows[0];
  return {
    medianRate: r?.median == null ? null : num(r.median),
    pages: num(r?.pages),
  };
}

/** One lead row, with the contact context the plain submission row lacks. */
export interface LeadRow {
  id: number;
  createdAt: Date | null;
  email: string;
  name: string | null;
  company: string | null;
  consentGiven: boolean;
  consentText: string | null;
  customerKey: string | null;
  contactFirstName: string | null;
  contactLastName: string | null;
  contactCompany: string | null;
  /** customer_metrics.frequency_band — 'frequent_vip' is the VIP test the rest
   *  of the app already uses. */
  frequencyBand: string | null;
  isNew: boolean;
}

/**
 * The leads table. LEFT JOINs customer_metrics and customer_contact purely to
 * READ the band and the company fallback — a submission whose customer_key is
 * null renders as "Not linked" and triggers nothing.
 */
export async function listSubmissionsWithContext(pageId: number, limit = 200): Promise<LeadRow[]> {
  await getDb();
  const { rows } = await getClient().query<{
    id: number | string;
    createdAt: Date | string | null;
    email: string;
    name: string | null;
    company: string | null;
    consentGiven: boolean;
    consentText: string | null;
    customerKey: string | null;
    contactFirstName: string | null;
    contactLastName: string | null;
    contactCompany: string | null;
    frequencyBand: string | null;
    isNew: boolean | null;
  }>(
    `WITH s AS (
       SELECT *, ${KEY_EXPR} AS k
         FROM landing_submissions s
        WHERE page_id = $1
     )
     SELECT s.id,
            s.created_at    AS "createdAt",
            s.email,
            s.name,
            s.company,
            s.consent_given AS "consentGiven",
            s.consent_text  AS "consentText",
            s.customer_key  AS "customerKey",
            m.first_name    AS "contactFirstName",
            m.last_name     AS "contactLastName",
            m.frequency_band AS "frequencyBand",
            cc.company      AS "contactCompany",
            (${IS_NEW_EXPR}) AS "isNew"
       FROM s
       LEFT JOIN customer_metrics m  ON m.customer_key  = s.customer_key
       LEFT JOIN customer_contact cc ON cc.customer_key = s.customer_key
      ORDER BY s.created_at DESC, s.id DESC
      LIMIT $2`,
    [pageId, limit],
  );
  return rows.map((r) => ({
    id: num(r.id),
    createdAt: r.createdAt == null ? null : r.createdAt instanceof Date ? r.createdAt : new Date(r.createdAt),
    email: r.email,
    name: r.name,
    company: r.company,
    consentGiven: Boolean(r.consentGiven),
    consentText: r.consentText,
    customerKey: r.customerKey,
    contactFirstName: r.contactFirstName,
    contactLastName: r.contactLastName,
    contactCompany: r.contactCompany,
    frequencyBand: r.frequencyBand,
    isNew: Boolean(r.isNew),
  }));
}

/** Every field a lead carries, for the manager-only CSV export. */
export interface LeadExportRow {
  createdAt: Date | string | null;
  email: string;
  name: string | null;
  phone: string | null;
  company: string | null;
  message: string | null;
  consentGiven: boolean;
  consentText: string | null;
  customerKey: string | null;
  sourceUrl: string | null;
  ip: string | null;
}

/** Unpaged read for the export route. Capped so one page cannot stream the
 *  whole table into memory; 100k matches the segment export's cap. */
export async function listSubmissionsForExport(pageId: number, limit = 100_000): Promise<LeadExportRow[]> {
  await getDb();
  const { rows } = await getClient().query<LeadExportRow>(
    `SELECT created_at    AS "createdAt",
            email,
            name,
            phone,
            company,
            message,
            consent_given AS "consentGiven",
            consent_text  AS "consentText",
            customer_key  AS "customerKey",
            source_url    AS "sourceUrl",
            ip
       FROM landing_submissions
      WHERE page_id = $1
      ORDER BY created_at DESC, id DESC
      LIMIT $2`,
    [pageId, limit],
  );
  return rows;
}
