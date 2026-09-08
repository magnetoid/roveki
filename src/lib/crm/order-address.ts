/**
 * Where a new order's address comes from.
 *
 * A rep starting an order for an existing customer should never have to retype
 * an address the store already knows. More than convenience: the address is what
 * WooCommerce computes tax against, so a draft without one is quoted against the
 * STORE's base address and can disagree with what the customer is finally
 * charged. Pre-filling it makes the quote honest by default.
 *
 * Two sources, and neither is sufficient alone:
 *   - `woo_orders.shipping` — the per-order shipping JSONB, in Woo's own key
 *     shape. Where the goods actually went, but empty on stores that never
 *     collect a separate shipping address, and it carries no email.
 *   - `customer_contact` — the BILLING address, distilled from the latest order
 *     (`src/lib/woo/contacts.ts`) and the one place a phone number reliably
 *     lives. Human corrections to it are protected by `manual_fields`, so it can
 *     be better than the raw order.
 *
 * Note `woo_orders.raw` is NOT a third source: order sync deliberately stores
 * `raw: null` (sync.ts — "orders are high-volume; raw is unused by analytics and
 * would bloat the DB"), so the full billing object is not retained per order.
 *
 * We therefore merge FIELD BY FIELD, shipping first, rather than choosing one
 * object wholesale — a shipping address with a postcode but no phone plus a
 * billing row with the phone should yield both.
 */
import { getClient } from "@/db";
import { customerKeyMatchSql } from "@/lib/crm/alias";
import type { DraftAddress } from "@/lib/crm/order-drafts";

function str(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t.length ? t : null;
}

/** First non-empty of the candidates. */
function pick(...vals: unknown[]): string | null {
  for (const v of vals) {
    const s = str(v);
    if (s) return s;
  }
  return null;
}

export interface CustomerOrderDefaults {
  address: DraftAddress | null;
  /** Currency of their most recent order, so a new draft matches it. */
  currency: string | null;
  /** Company, surfaced separately for the draft's own column. */
  companyName: string | null;
}

const EMPTY: CustomerOrderDefaults = { address: null, currency: null, companyName: null };

interface Row {
  shipping: Record<string, unknown> | null;
  currency: string | null;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  company: string | null;
  address1: string | null;
  address2: string | null;
  city: string | null;
  state: string | null;
  postcode: string | null;
  country: string | null;
}

/**
 * The address and currency to start a new order for this customer with.
 *
 * Alias-aware: after a merge, the survivor's most recent order may still be
 * filed under the merged-away key. Reading only the survivor's own orders would
 * hand the operator a stale address, or none at all.
 *
 * Returns empty defaults rather than throwing when the customer has never
 * ordered — a first-time buyer is a normal case, not an error.
 */
export async function customerOrderDefaults(customerKey: string): Promise<CustomerOrderDefaults> {
  const key = customerKey.trim().toLowerCase();
  if (!key) return EMPTY;

  // One round trip: the newest order that HAS a shipping address (there may be
  // none), plus the contact row, plus the name from metrics. The shipping
  // subquery is ordered independently of the currency one deliberately — the
  // newest order is the right currency even when an older one is the only source
  // of an address.
  const { rows } = await getClient().query<Row>(
    `SELECT
       (SELECT o.shipping FROM woo_orders o
         WHERE ${customerKeyMatchSql("o.email_normalized", "$1")}
           AND o.shipping IS NOT NULL
           AND coalesce(o.shipping ->> 'address_1', '') <> ''
         ORDER BY o.date_created DESC NULLS LAST
         LIMIT 1) AS shipping,
       (SELECT o.currency FROM woo_orders o
         WHERE ${customerKeyMatchSql("o.email_normalized", "$1")}
           AND o.currency IS NOT NULL
         ORDER BY o.date_created DESC NULLS LAST
         LIMIT 1) AS currency,
       m.first_name AS "firstName",
       m.last_name  AS "lastName",
       c.phone, c.company, c.address1, c.address2, c.city, c.state, c.postcode, c.country
     FROM (SELECT $1::text AS k) t
     LEFT JOIN customer_metrics m ON m.customer_key = t.k
     LEFT JOIN customer_contact c ON c.customer_key = t.k`,
    [key],
  );
  const r = rows[0];
  if (!r) return EMPTY;

  const s = (r.shipping && typeof r.shipping === "object" ? r.shipping : {}) as Record<string, unknown>;

  /**
   * WHO they are, kept separate from WHERE the parcel goes.
   *
   * These two used to be one object, and the whole thing was discarded together
   * when the postal part wasn't usable — so a customer with a name, a company
   * and a phone on file but no street address opened a completely blank quote,
   * and the operator retyped facts the CRM was holding. Reported from the
   * editor: "when I add my mail in the modal and go to the next screen, data
   * should be populated about me as customer."
   *
   * A name is not a tax basis. Dropping it with the address protected nothing.
   */
  const identity: Record<string, string> = {};
  /** WHERE it goes — the part that decides tax, and the part worth being strict about. */
  const postal: Record<string, string> = {};
  const set = (into: Record<string, string>, k: string, v: string | null) => {
    if (v) into[k] = v;
  };
  set(identity, "first_name", pick(s.first_name, r.firstName));
  set(identity, "last_name", pick(s.last_name, r.lastName));
  set(identity, "company", pick(s.company, r.company));
  // Phone only ever comes from the contact row in practice; shipping rarely has
  // one. It matters because couriers ask for it.
  set(identity, "phone", pick(s.phone, r.phone));

  set(postal, "address_1", pick(s.address_1, r.address1));
  set(postal, "address_2", pick(s.address_2, r.address2));
  set(postal, "city", pick(s.city, r.city));
  set(postal, "state", pick(s.state, r.state));
  set(postal, "postcode", pick(s.postcode, r.postcode));
  set(postal, "country", pick(s.country, r.country));

  // A country alone is not an address — Woo defaults one onto every order, so
  // accepting that would fill a single field and give the operator false
  // confidence that the tax basis is right. Unchanged: the postal half is still
  // all-or-nothing, it just no longer takes the person's name down with it.
  const usable = Boolean(postal.address_1 || postal.postcode || postal.city);
  // ISO-3166 alpha-2 is what the draft schema allows; a longer value is a store
  // holding a country NAME, which WooCommerce would reject on the order.
  if (postal.country && postal.country.length !== 2) delete postal.country;

  const address = { ...identity, ...(usable ? postal : {}) };

  return {
    address: Object.keys(address).length ? (address as DraftAddress) : null,
    currency: str(r.currency),
    companyName: pick(s.company, r.company),
  };
}
