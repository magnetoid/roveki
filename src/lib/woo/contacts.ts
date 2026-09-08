/**
 * Recover contact details (phone, clinic=company, address) from WooCommerce
 * order billing into customer_contact. Keyed by normalized email; the latest
 * order's billing wins (source_date guard), and a non-null field never gets
 * overwritten with null.
 */
import { getClient } from "@/db";
import { emailOrNull } from "@/lib/normalize";
import { normalizeCompanyName } from "@/lib/crm/dedup";
import type { WooOrderRaw } from "./client";

type Billing = NonNullable<WooOrderRaw["billing"]>;

export interface ContactInput {
  customerKey: string;
  name: string | null;
  phone: string | null;
  company: string | null;
  address1: string | null;
  address2: string | null;
  city: string | null;
  state: string | null;
  postcode: string | null;
  country: string | null;
  sourceDate: Date | null;
}

const clean = (v?: string | null): string | null => {
  const t = (v ?? "").trim();
  return t || null;
};

export function contactFromBilling(
  b: Billing | undefined,
  sourceDate: Date | null,
): ContactInput | null {
  // customer_key must be an email-shaped, normalized address (the same key the
  // rest of the pipeline uses) — skip billing without a usable email.
  const customerKey = emailOrNull(b?.email);
  if (!customerKey) return null;
  const name = [clean(b?.first_name), clean(b?.last_name)].filter(Boolean).join(" ") || null;
  return {
    customerKey,
    name,
    phone: clean(b?.phone),
    company: clean(b?.company),
    address1: clean(b?.address_1),
    address2: clean(b?.address_2),
    city: clean(b?.city),
    state: clean(b?.state),
    postcode: clean(b?.postcode),
    country: clean(b?.country),
    sourceDate,
  };
}

export async function upsertContacts(inputs: ContactInput[]): Promise<number> {
  if (!inputs.length) return 0;

  // Merged identities: billing under a merged-away email belongs to the
  // surviving contact. Resolving through customer_aliases here keeps the
  // loser's contact row from resurrecting on every order sync — its billing
  // just NULL-fills the winner's row instead.
  const keys = [...new Set(inputs.map((c) => c.customerKey))];
  const { rows: aliasRows } = await getClient().query<{ old_key: string; new_key: string }>(
    "select old_key, new_key from customer_aliases where old_key = any($1)",
    [keys],
  );
  let resolved = inputs;
  if (aliasRows.length) {
    const aliasMap = new Map(aliasRows.map((a) => [a.old_key, a.new_key]));
    resolved = inputs.map((c) => {
      const target = aliasMap.get(c.customerKey);
      return target ? { ...c, customerKey: target } : c;
    });
  }

  // Canonical company spellings: billing keeps re-importing variant spellings
  // ("ACME Limited") forever — map them onto the chosen canonical so a company
  // rename on the Deduplication page persists across syncs.
  const norms = [...new Set(resolved.map((c) => (c.company ? normalizeCompanyName(c.company) : "")).filter(Boolean))];
  if (norms.length) {
    const { rows: canon } = await getClient().query<{ normalized: string; canonical: string }>(
      "select normalized, canonical from company_canonical where normalized = any($1)",
      [norms],
    );
    if (canon.length) {
      const canonMap = new Map(canon.map((r) => [r.normalized, r.canonical]));
      resolved = resolved.map((c) => {
        const to = c.company ? canonMap.get(normalizeCompanyName(c.company)) : undefined;
        return to && to !== c.company ? { ...c, company: to } : c;
      });
    }
  }

  // Dedupe within the batch (Postgres forbids hitting a conflict row twice),
  // keeping the most recent billing per customer.
  const map = new Map<string, ContactInput>();
  for (const c of resolved) {
    const ex = map.get(c.customerKey);
    if (!ex || (c.sourceDate?.getTime() ?? 0) >= (ex.sourceDate?.getTime() ?? 0)) {
      map.set(c.customerKey, c);
    }
  }
  const rows = [...map.values()];
  if (!rows.length) return 0;

  const COLS = 11;
  const values: unknown[] = [];
  const tuples = rows
    .map((r, i) => {
      const b = i * COLS;
      values.push(
        r.customerKey,
        r.name,
        r.phone,
        r.company,
        r.address1,
        r.address2,
        r.city,
        r.state,
        r.postcode,
        r.country,
        r.sourceDate ? r.sourceDate.toISOString() : null,
      );
      return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7},$${b + 8},$${b + 9},$${b + 10},$${b + 11})`;
    })
    .join(",");

  await getClient().query(
    `INSERT INTO customer_contact
       (customer_key, name, phone, company, address1, address2, city, state, postcode, country, source_date)
     VALUES ${tuples}
     ON CONFLICT (customer_key) DO UPDATE SET
       -- A field a human edited here WINS over the store's billing. Without this,
       -- correcting a typo'd phone number lasted until the next order re-import
       -- (minutes), because the billing on that order still carried the typo and
       -- source_date >= made it the winner.
       --
       -- EVERY editable field is pinned, including the postal ones. They were
       -- not: name/phone/company honoured manual_fields while address1..country
       -- used a plain COALESCE, so an address typed on a quote — which
       -- learnContactFromDraft records AS human-set, and which the changelog
       -- promised would survive — was replaced by the next order carrying any
       -- billing address. The protection was asserted in three places and
       -- implemented in none of them; its test asserted the pin STRING was
       -- present and never ran this statement, so it could not fail.
       name     = CASE WHEN 'name' = ANY(COALESCE(customer_contact.manual_fields, '{}'))
                       THEN customer_contact.name ELSE COALESCE(EXCLUDED.name, customer_contact.name) END,
       phone    = CASE WHEN 'phone' = ANY(COALESCE(customer_contact.manual_fields, '{}'))
                       THEN customer_contact.phone ELSE COALESCE(EXCLUDED.phone, customer_contact.phone) END,
       company  = CASE WHEN 'company' = ANY(COALESCE(customer_contact.manual_fields, '{}'))
                       THEN customer_contact.company ELSE COALESCE(EXCLUDED.company, customer_contact.company) END,
       address1 = CASE WHEN 'address1' = ANY(COALESCE(customer_contact.manual_fields, '{}'))
                       THEN customer_contact.address1 ELSE COALESCE(EXCLUDED.address1, customer_contact.address1) END,
       address2 = CASE WHEN 'address2' = ANY(COALESCE(customer_contact.manual_fields, '{}'))
                       THEN customer_contact.address2 ELSE COALESCE(EXCLUDED.address2, customer_contact.address2) END,
       city     = CASE WHEN 'city' = ANY(COALESCE(customer_contact.manual_fields, '{}'))
                       THEN customer_contact.city ELSE COALESCE(EXCLUDED.city, customer_contact.city) END,
       state    = CASE WHEN 'state' = ANY(COALESCE(customer_contact.manual_fields, '{}'))
                       THEN customer_contact.state ELSE COALESCE(EXCLUDED.state, customer_contact.state) END,
       postcode = CASE WHEN 'postcode' = ANY(COALESCE(customer_contact.manual_fields, '{}'))
                       THEN customer_contact.postcode ELSE COALESCE(EXCLUDED.postcode, customer_contact.postcode) END,
       country  = CASE WHEN 'country' = ANY(COALESCE(customer_contact.manual_fields, '{}'))
                       THEN customer_contact.country ELSE COALESCE(EXCLUDED.country, customer_contact.country) END,
       source_date = EXCLUDED.source_date,
       updated_at  = now()
     WHERE customer_contact.source_date IS NULL
        OR EXCLUDED.source_date >= customer_contact.source_date`,
    values,
  );
  return rows.length;
}
