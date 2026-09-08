/**
 * Cross-reference Lead Finder prospects against existing customers — "do we
 * already know, or have we shipped to, this business?" (Lead Finder plugin).
 *
 * CONSERVATIVE by design: matches only on strong signals — website domain vs a
 * customer's email domain, an exact phone number, or a near-exact normalized
 * company name. Free-mail domains (gmail, outlook, …) never match on domain, so
 * two unrelated gmail customers can't collide. One batched query, bounded by the
 * ~40 places in a search page.
 */
import { getClient } from "@/db";
import { domainFromWebsite } from "@/lib/leadfinder/enrich";

export interface ProspectMatch {
  customerKey: string;
  /** Company or contact name — for the badge tooltip / link text. */
  label: string;
  /** True when the matched customer has orders → "existing customer (shipped)". */
  hasOrders: boolean;
  reason: "domain" | "phone" | "company";
}

export interface MatchablePlace {
  placeId: string;
  name: string;
  phone: string | null;
  website: string | null;
}

/** Free/consumer mail hosts must never count as a business-domain match. */
const FREE_MAIL = new Set([
  "gmail.com", "googlemail.com", "hotmail.com", "hotmail.co.uk", "outlook.com",
  "yahoo.com", "yahoo.co.uk", "icloud.com", "me.com", "aol.com", "live.com",
  "live.co.uk", "btinternet.com", "sky.com", "msn.com", "protonmail.com",
]);

const digits = (s: string | null | undefined): string => (s ?? "").replace(/\D/g, "");

/** lower → drop a trailing company suffix → strip punctuation → collapse spaces.
 * MUST stay in lockstep with the SQL expression in the WHERE clause below. */
function normCompany(s: string | null | undefined): string {
  return (s ?? "")
    .toLowerCase()
    .replace(/\s+(ltd|limited|llp|plc|inc|co)\.?$/i, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Business domain of a place's website, excluding free-mail hosts. */
function placeDomain(website: string | null): string | null {
  const d = domainFromWebsite(website);
  return d && !FREE_MAIL.has(d) ? d : null;
}

/**
 * Map each place to an existing customer when a strong signal matches. Places
 * with no match are simply absent from the returned record.
 */
export async function matchPlacesToCustomers(
  places: MatchablePlace[],
): Promise<Record<string, ProspectMatch>> {
  if (!places.length) return {};

  const domains = new Set<string>();
  const phones = new Set<string>();
  const companies = new Set<string>();
  for (const p of places) {
    const d = placeDomain(p.website);
    if (d) domains.add(d);
    const ph = digits(p.phone);
    if (ph.length >= 7) phones.add(ph);
    const c = normCompany(p.name);
    if (c.length >= 4) companies.add(c);
  }
  const dArr = [...domains];
  const phArr = [...phones];
  const cArr = [...companies];
  if (!dArr.length && !phArr.length && !cArr.length) return {};

  const client = getClient();
  const { rows } = await client.query<{
    customer_key: string;
    email: string | null;
    first_name: string | null;
    last_name: string | null;
    orders_count: number;
    phone: string | null;
    company: string | null;
  }>(
    `SELECT cm.customer_key, cm.email, cm.first_name, cm.last_name,
            COALESCE(cm.orders_count, 0)::int AS orders_count, cc.phone, cc.company
       FROM customer_metrics cm
       LEFT JOIN customer_contact cc ON cc.customer_key = cm.customer_key
      WHERE (cardinality($1::text[]) > 0 AND lower(split_part(coalesce(cm.email, ''), '@', 2)) = ANY($1))
         OR (cardinality($2::text[]) > 0 AND regexp_replace(coalesce(cc.phone, ''), '\\D', '', 'g') = ANY($2))
         OR (cardinality($3::text[]) > 0 AND btrim(regexp_replace(regexp_replace(lower(regexp_replace(coalesce(cc.company, ''), '\\s+(ltd|limited|llp|plc|inc|co)\\.?$', '', 'i')), '[^a-z0-9 ]+', ' ', 'g'), '\\s+', ' ', 'g')) = ANY($3))
      LIMIT 2000`,
    [dArr, phArr, cArr],
  );

  interface Cust {
    key: string;
    label: string;
    hasOrders: boolean;
    emailDomain: string;
    phone: string;
    company: string;
  }
  const byDomain = new Map<string, Cust>();
  const byPhone = new Map<string, Cust>();
  const byCompany = new Map<string, Cust>();
  for (const r of rows) {
    const rawDomain = (r.email ?? "").split("@")[1]?.toLowerCase() ?? "";
    const cust: Cust = {
      key: r.customer_key,
      label: r.company || [r.first_name, r.last_name].filter(Boolean).join(" ") || r.customer_key,
      hasOrders: (r.orders_count ?? 0) > 0,
      emailDomain: rawDomain && !FREE_MAIL.has(rawDomain) ? rawDomain : "",
      phone: digits(r.phone),
      company: normCompany(r.company),
    };
    // First writer wins (a customer with orders sorts naturally by query order,
    // but ties are harmless — any real match is a valid "already known").
    if (cust.emailDomain && !byDomain.has(cust.emailDomain)) byDomain.set(cust.emailDomain, cust);
    if (cust.phone.length >= 7 && !byPhone.has(cust.phone)) byPhone.set(cust.phone, cust);
    if (cust.company.length >= 4 && !byCompany.has(cust.company)) byCompany.set(cust.company, cust);
  }

  const out: Record<string, ProspectMatch> = {};
  for (const p of places) {
    const d = placeDomain(p.website);
    const ph = digits(p.phone);
    const c = normCompany(p.name);
    // Priority: domain > phone > company.
    const hit =
      (d ? byDomain.get(d) && { cust: byDomain.get(d)!, reason: "domain" as const } : null) ||
      (ph.length >= 7 ? byPhone.get(ph) && { cust: byPhone.get(ph)!, reason: "phone" as const } : null) ||
      (c.length >= 4 ? byCompany.get(c) && { cust: byCompany.get(c)!, reason: "company" as const } : null) ||
      null;
    if (hit) {
      out[p.placeId] = { customerKey: hit.cust.key, label: hit.cust.label, hasOrders: hit.cust.hasOrders, reason: hit.reason };
    }
  }
  return out;
}
