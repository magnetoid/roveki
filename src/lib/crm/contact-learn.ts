/**
 * Remembering an address typed on a quote.
 *
 * A customer the CRM has never shipped to has no address on file, so every
 * quote for them started blank and the operator typed the same address again.
 * Nothing carried it back: the address lived on the draft, went onto the order,
 * and was gone by the next quote.
 *
 * THE ONE RULE: ONLY EMPTY FIELDS ARE FILLED.
 *
 * This is the same rule the editor's own prefill obeys, and it is what makes
 * learning safe to do automatically. An operator may deliberately ship one
 * order to a different site — a clinic's second branch, a customer's hotel —
 * and if that overwrote the address on their record, the CRM would slowly fill
 * with the last place anything happened to go. Because only blanks are filled,
 * a customer who already has an address is never touched, and a customer who
 * has none gets the first real one anybody typed. The reported case is exactly
 * the second: name, phone and company known, every postal column NULL.
 *
 * WHY manual_fields MATTERS HERE. The WooCommerce billing upsert rewrites
 * `customer_contact` from the latest order on every sync. Without recording
 * that a human set these, a learned address would look saved and then quietly
 * disappear on the next import — the precise bug that column was added for. So
 * anything learned here is pinned, additively, never replacing what someone
 * pinned before.
 */
import { sql, eq } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { getDb } from "@/db";
import { customerContact } from "@/db/schema";

/** Draft address key → `customer_contact` column. Names are deliberately absent:
 * they live on `customer_metrics`, where a store-sourced name is not editable in
 * the app at all, and routing around that rule here would be a second, hidden
 * way to change something the profile page refuses to change. */
const LEARNABLE = {
  address_1: "address1",
  address_2: "address2",
  city: "city",
  state: "state",
  postcode: "postcode",
  country: "country",
  phone: "phone",
  company: "company",
} as const;

type DraftKey = keyof typeof LEARNABLE;

export interface LearnResult {
  /** Contact columns actually written. Empty when there was nothing to learn —
   * the common case, and the signal to stay quiet rather than log a no-op. */
  learned: string[];
}

/**
 * Add field names to `customer_contact.manual_fields` without dropping what is
 * already pinned there.
 *
 * ONE definition, used by every writer, because there was already a second copy
 * of this expression in the contact profile route — and it did not work. Both
 * were written as `${fields}::text[]`, which looks like it binds an array and
 * does not: drizzle expands a JS array into one parameter per element, so
 * Postgres sees `($1, $2)::text[]`, reads it as a RECORD, and refuses with
 * "cannot cast type record to text[]". The statement fails, and with it every
 * attempt to save a phone or company on a contact.
 *
 * ARRAY[$1, $2]::text[] is the form that actually binds an array.
 */
export function pinnedFieldsSql(column: AnyPgColumn, fields: string[]) {
  return sql`(
    SELECT array_agg(DISTINCT f) FROM unnest(
      COALESCE(${column}, '{}'::text[])
        || ARRAY[${sql.join(
          fields.map((f) => sql`${f}`),
          sql`, `,
        )}]::text[]
    ) AS f)`;
}

function clean(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t.length ? t : null;
}

/**
 * Fill the blanks on a customer's contact record from an address typed on a
 * quote. Returns which columns were written.
 *
 * Never throws for an unknown customer or an address with nothing new in it —
 * both are ordinary, and a save must not fail because there was nothing to
 * remember.
 */
export async function learnContactFromDraft(
  customerKey: string | null | undefined,
  address: Record<string, unknown> | null | undefined,
): Promise<LearnResult> {
  const key = (customerKey ?? "").trim().toLowerCase();
  if (!key || !address || typeof address !== "object") return { learned: [] };

  // What the quote offers, ignoring blanks.
  const offered = new Map<string, string>();
  for (const [draftKey, column] of Object.entries(LEARNABLE) as [DraftKey, string][]) {
    const v = clean(address[draftKey]);
    if (v) offered.set(column, v);
  }
  // A country that isn't ISO-3166 alpha-2 is a store holding a country NAME,
  // which WooCommerce rejects on an order — so it must not be learned either.
  if (offered.get("country")?.length !== 2) offered.delete("country");
  if (!offered.size) return { learned: [] };

  const db = await getDb();
  const [existing] = await db
    .select({
      address1: customerContact.address1,
      address2: customerContact.address2,
      city: customerContact.city,
      state: customerContact.state,
      postcode: customerContact.postcode,
      country: customerContact.country,
      phone: customerContact.phone,
      company: customerContact.company,
    })
    .from(customerContact)
    .where(eq(customerContact.customerKey, key))
    .limit(1);

  // Only the blanks. A row that doesn't exist yet is all blanks.
  const set: Record<string, string> = {};
  for (const [column, value] of offered) {
    const current = existing ? clean((existing as Record<string, unknown>)[column]) : null;
    if (!current) set[column] = value;
  }
  const learned = Object.keys(set);
  if (!learned.length) return { learned: [] };

  await db
    .insert(customerContact)
    .values({ customerKey: key, ...set, manualFields: learned })
    .onConflictDoUpdate({
      target: customerContact.customerKey,
      set: {
        ...set,
        updatedAt: new Date(),
        // Additive and de-duplicated: learning an address must not un-pin a
        // phone number someone corrected by hand last week.
        manualFields: pinnedFieldsSql(customerContact.manualFields, learned),
      },
    });

  return { learned };
}
