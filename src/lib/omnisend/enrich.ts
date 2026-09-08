/** §7 Omnisend READ enrichment. Paginates the Omnisend Contacts API (GET only)
 * and upserts email-marketing status/consent/tags for emails that match an
 * existing customer. Never writes to Omnisend. */
import { sql } from "drizzle-orm";
import { getDb, getClient } from "@/db";
import { omnisendContacts } from "@/db/schema";
import { omnisendFetch } from "./client";
import { tsOrNull } from "./util";
import { emailOrNull as normEmail } from "@/lib/normalize";
import { rateLimit } from "@/lib/redis";

interface OmnisendContact {
  email?: string;
  contactID?: string;
  createdAt?: string;
  updatedAt?: string;
  status?: string;
  tags?: string[];
  segments?: string[];
  phone?: string | null;
  city?: string;
  country?: string;
  postalCode?: string;
  customProperties?: Record<string, unknown> | null;
  identifiers?: Array<{
    type?: string;
    channels?: { email?: { status?: string; statusDate?: string } };
  }>;
}
interface ContactsResp {
  contacts?: OmnisendContact[];
  paging?: { next?: string | null };
}

/** Fill missing CRM contact details (phone, city, country, postcode) from Omnisend. */
export async function gapFillFromOmnisend(): Promise<{ phone: number; location: number }> {
  const c = getClient();
  const ph = await c.query(
    `update customer_contact cc set phone = oc.phone, updated_at = now()
       from omnisend_contacts oc
      where oc.customer_key = cc.customer_key and oc.phone is not null and coalesce(cc.phone,'') = ''
      returning cc.customer_key`,
  );
  const loc = await c.query(
    `update customer_contact cc set
        city = coalesce(nullif(cc.city,''), oc.city),
        country = coalesce(nullif(cc.country,''), oc.country),
        postcode = coalesce(nullif(cc.postcode,''), oc.postal_code),
        updated_at = now()
       from omnisend_contacts oc
      where oc.customer_key = cc.customer_key
        and (oc.city is not null or oc.country is not null or oc.postal_code is not null)
        and (coalesce(cc.city,'') = '' or coalesce(cc.country,'') = '' or coalesce(cc.postcode,'') = '')
      returning cc.customer_key`,
  );
  return { phone: ph.rows.length, location: loc.rows.length };
}

export interface OmnisendStatus {
  status: string | null;
  emailStatus: string | null;
  consentAt: string | Date | null;
  tags: string[] | null;
  segmentsCount: number | null;
  omnisendUpdatedAt: string | Date | null; // last Omnisend activity (for §7/§12 recency)
  syncedAt: string | Date | null;
}

/**
 * Re-read ONE contact's subscription status from Omnisend and update the mirror.
 *
 * The consent gate reads a mirror that, until now, nothing ever refreshed on a
 * schedule — it was only ever populated by someone clicking a button. An
 * unsubscribe therefore stayed invisible indefinitely, and the app kept emailing
 * a contact who had opted out. That is a consent breach, not a stale number.
 *
 * GET only, one contact, and it returns quietly on any failure: an Omnisend
 * outage must not block sending, and falling back to the mirror is exactly the
 * behaviour that existed before this function, so there is no regression when
 * the API is unreachable.
 *
 * Returns the fresh status when it managed to read one, else null.
 */
export async function refreshOmnisendStatus(customerKey: string): Promise<OmnisendStatus | null> {
  const email = normEmail(customerKey);
  if (!email) return null;
  // Bound the amplification. A broadcast to thousands of contacts must not turn
  // into thousands of Omnisend lookups: past this cap the caller keeps using the
  // mirror, which the scheduled bulk pull keeps fresh anyway. The cap protects
  // Omnisend's rate limit and the send's wall clock, and it degrades to exactly
  // the pre-existing behaviour rather than failing.
  if (!(await rateLimit("omnisend:consent-refresh", 120, 60)).ok) return null;
  try {
    const r = await omnisendFetch<ContactsResp>("contacts", { query: { email, limit: 1 } });
    const c = (r.contacts ?? [])[0];
    if (!c) return null;
    const emailCh = c.identifiers?.find((i) => i.type === "email")?.channels?.email;
    const db = await getDb();
    await db
      .insert(omnisendContacts)
      .values({
        customerKey: email,
        contactId: c.contactID ?? null,
        status: c.status ?? null,
        emailStatus: emailCh?.status ?? null,
        consentAt: tsOrNull(emailCh?.statusDate),
        omnisendUpdatedAt: tsOrNull(c.updatedAt),
      })
      .onConflictDoUpdate({
        target: omnisendContacts.customerKey,
        // Consent fields only. A targeted refresh must not blank the enrichment
        // (tags, segments, address) that the full pull populates and this
        // single-contact query does not carry in the same shape.
        set: {
          contactId: sql`excluded.contact_id`,
          status: sql`excluded.status`,
          emailStatus: sql`excluded.email_status`,
          consentAt: sql`excluded.consent_at`,
          omnisendUpdatedAt: sql`excluded.omnisend_updated_at`,
          syncedAt: sql`now()`,
        },
      });
    return getOmnisendStatus(email);
  } catch {
    return null; // graceful-off: the caller falls back to the mirror
  }
}

/** Email-marketing enrichment for one customer (null if never synced/matched). */
export async function getOmnisendStatus(customerKey: string): Promise<OmnisendStatus | null> {
  const { rows } = await getClient().query(
    `SELECT status, email_status AS "emailStatus", consent_at AS "consentAt",
            tags, segments_count AS "segmentsCount",
            omnisend_updated_at AS "omnisendUpdatedAt", synced_at AS "syncedAt"
       FROM omnisend_contacts WHERE customer_key = $1`,
    [customerKey],
  );
  return (rows[0] as unknown as OmnisendStatus | undefined) ?? null;
}

type Insert = typeof omnisendContacts.$inferInsert;

export async function enrichFromOmnisend(
  opts: {
    max?: number;
    onProgress?: (scanned: number, matched: number) => void;
    /**
     * Stop paginating once this long has elapsed, and report where to resume.
     *
     * The nightly cron runs seven things on one 300s function and the last two
     * (Google Calendar + Tasks) have no other driver. A platform timeout is not
     * a catchable error — it skips every per-step try/catch and logs nothing —
     * so an unbounded step here doesn't fail loudly, it silently stops Google
     * sync running at all, every night, forever. The route's own header spells
     * that hazard out and gives the other heavy steps a slice each; this one
     * was added later and never got one.
     */
    budgetMs?: number;
    /** Resume token from a previous budget-limited pass (see `nextAfter`). */
    after?: string | null;
  } = {},
): Promise<{ scanned: number; matched: number; nextAfter: string | null; done: boolean }> {
  const db = await getDb();
  const max = opts.max ?? Number.POSITIVE_INFINITY;
  // `!= null`, not a truthiness check: a budget of 0 is a real instruction —
  // "you have no time left, do one page and hand back a cursor". Read as falsy
  // it would mean "unbounded", so a caller passing its REMAINING budget would
  // get exactly the runaway pagination the budget exists to stop, at precisely
  // the moment there is no time for it.
  const deadline = opts.budgetMs != null ? Date.now() + opts.budgetMs : Number.POSITIVE_INFINITY;

  // Only enrich emails we actually have as customers.
  const { rows: ckRows } = await getClient().query("select customer_key from customer_metrics", []);
  const customerKeys = new Set<string>(ckRows.map((r) => r.customer_key as string));

  let after: string | undefined = opts.after ?? undefined;
  let scanned = 0;
  let matched = 0;
  let ranOutOfTime = false;
  const buf = new Map<string, Insert>();

  async function flush() {
    if (!buf.size) return;
    const rows = [...buf.values()];
    await db
      .insert(omnisendContacts)
      .values(rows)
      .onConflictDoUpdate({
        target: omnisendContacts.customerKey,
        set: {
          contactId: sql`excluded.contact_id`,
          status: sql`excluded.status`,
          emailStatus: sql`excluded.email_status`,
          consentAt: sql`excluded.consent_at`,
          tags: sql`excluded.tags`,
          segmentsCount: sql`excluded.segments_count`,
          segmentIds: sql`excluded.segment_ids`,
          omnisendCreatedAt: sql`excluded.omnisend_created_at`,
          omnisendUpdatedAt: sql`excluded.omnisend_updated_at`,
          phone: sql`excluded.phone`,
          city: sql`excluded.city`,
          country: sql`excluded.country`,
          postalCode: sql`excluded.postal_code`,
          customProperties: sql`excluded.custom_properties`,
          syncedAt: sql`now()`,
        },
      });
    buf.clear();
  }

  do {
    const r = await omnisendFetch<ContactsResp>("contacts", { query: { limit: 250, after } });
    for (const c of r.contacts ?? []) {
      scanned++;
      const key = normEmail(c.email);
      if (!key || !customerKeys.has(key)) continue;
      const emailCh = c.identifiers?.find((i) => i.type === "email")?.channels?.email;
      const clean = (v?: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
      buf.set(key, {
        customerKey: key,
        contactId: c.contactID ?? null,
        status: c.status ?? null,
        emailStatus: emailCh?.status ?? null,
        consentAt: tsOrNull(emailCh?.statusDate),
        tags: Array.isArray(c.tags) && c.tags.length ? c.tags : null,
        segmentsCount: Array.isArray(c.segments) ? c.segments.length : null,
        segmentIds: Array.isArray(c.segments) && c.segments.length ? c.segments : null,
        omnisendCreatedAt: tsOrNull(c.createdAt),
        omnisendUpdatedAt: tsOrNull(c.updatedAt),
        phone: clean(c.phone),
        city: clean(c.city),
        country: clean(c.country),
        postalCode: clean(c.postalCode),
        customProperties: c.customProperties && Object.keys(c.customProperties).length ? c.customProperties : null,
      });
      matched++;
      if (buf.size >= 500) await flush();
    }
    opts.onProgress?.(scanned, matched);
    const next = r.paging?.next;
    after = next ? (new URL(next).searchParams.get("after") ?? undefined) : undefined;
    // Checked AFTER advancing the cursor, so `after` names the page we have not
    // yet fetched — that is what the caller persists to resume from.
    if (after && Date.now() >= deadline) {
      ranOutOfTime = true;
      break;
    }
  } while (after && scanned < max);

  await flush();
  // `done` means the whole list was walked, so the caller clears its cursor and
  // the next pass starts fresh. Otherwise `nextAfter` is where to pick up.
  return { scanned, matched, nextAfter: ranOutOfTime ? (after ?? null) : null, done: !ranOutOfTime };
}
