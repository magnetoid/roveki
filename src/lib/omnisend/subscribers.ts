/**
 * §7 Omnisend SUBSCRIBER import. Pulls Omnisend contacts that are NOT already
 * customers (they signed up but never placed an order) and lands them in the
 * contact book as `source='subscriber'` — marketable leads that the order-based
 * enrichment (enrich.ts) deliberately skips.
 *
 * Consent-safe: only SUBSCRIBED emails are imported, never unsubscribed people,
 * and never anyone who has been erased (the gdpr_erasures journal is the
 * suppression list — see erasedKeys).
 * Idempotent: onConflictDoNothing, so re-running never duplicates. GET-only —
 * never writes to Omnisend. Subscribers survive recompute (it rebuilds only
 * source='woo' rows); a subscriber who later places a paid order is rebuilt as a
 * normal customer.
 */
import { getDb, getClient } from "@/db";
import { customerMetrics, customerContact } from "@/db/schema";
import { omnisendFetch } from "./client";
import { erasedKeys } from "@/lib/compliance/gdpr";
import { emailOrNull as normEmail } from "@/lib/normalize";

interface OmniContact {
  email?: string;
  firstName?: string;
  lastName?: string;
  status?: string;
  phone?: string | null;
  city?: string;
  country?: string;
  postalCode?: string;
  identifiers?: Array<{ type?: string; channels?: { email?: { status?: string } } }>;
}
interface ContactsResp {
  contacts?: OmniContact[];
  paging?: { next?: string | null };
}

const clean = (v?: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Is this Omnisend contact a consented (subscribed) email? */
function isSubscribed(c: OmniContact): boolean {
  const emailStatus = c.identifiers?.find((i) => i.type === "email")?.channels?.email?.status;
  return (emailStatus ?? c.status) === "subscribed";
}

export async function importOmnisendSubscribers(
  opts: { max?: number; onProgress?: (scanned: number, created: number) => void } = {},
): Promise<{ scanned: number; created: number }> {
  const db = await getDb();
  const max = opts.max ?? Number.POSITIVE_INFINITY;

  // Everyone we already have (customers + prior subscribers) — never re-create.
  const { rows: ckRows } = await getClient().query("select customer_key from customer_metrics", []);
  const known = new Set<string>(ckRows.map((r) => r.customer_key as string));

  // ...and everyone we have ERASED. This import is the one place an erasure
  // could be silently undone: erasing someone removes their customer_metrics
  // row, which is the only thing `known` was built from, so the very next sync
  // treated them as a brand-new subscriber and re-created their name, phone,
  // city, country and postcode. Omnisend still holds them — the charter forbids
  // us deleting them there — so the source will offer them back on every sync,
  // forever. Seeded into the same set, so an erased subject is skipped by
  // exactly the same line that skips an existing contact.
  //
  // This is NOT the documented WooCommerce carve-out. That one is honest because
  // the app cannot reach the shop's own copy; here the app owns the whole import
  // pipeline, so re-creating them is a choice, not a limitation.
  for (const k of await erasedKeys()) known.add(k);

  let after: string | undefined;
  let scanned = 0;
  let created = 0;
  const now = new Date();

  do {
    const r = await omnisendFetch<ContactsResp>("contacts", { query: { limit: 250, after } });
    const batch: {
      key: string;
      firstName: string | null;
      lastName: string | null;
      phone: string | null;
      city: string | null;
      country: string | null;
      postcode: string | null;
    }[] = [];

    for (const c of r.contacts ?? []) {
      scanned++;
      const key = normEmail(c.email);
      if (!key || known.has(key) || !isSubscribed(c)) continue;
      known.add(key); // dedupe within this run (an email can't repeat across pages, but be safe)
      batch.push({
        key,
        firstName: clean(c.firstName),
        lastName: clean(c.lastName),
        phone: clean(c.phone),
        city: clean(c.city),
        country: clean(c.country),
        postcode: clean(c.postalCode),
      });
    }

    if (batch.length) {
      // RETURNING counts rows that were actually INSERTED. `onConflictDoNothing`
      // silently skips existing customers, so counting the batch length reported
      // every already-known contact as newly created — an import of 4,000
      // subscribers who were all already customers claimed "4,000 created".
      const inserted = await db
        .insert(customerMetrics)
        .values(
          batch.map((b) => ({
            customerKey: b.key,
            source: "subscriber",
            email: b.key,
            firstName: b.firstName,
            lastName: b.lastName,
            computedAt: now,
          })),
        )
        .onConflictDoNothing()
        .returning({ key: customerMetrics.customerKey });

      const contacts = batch
        .filter((b) => b.phone || b.city || b.country || b.postcode)
        .map((b) => ({
          customerKey: b.key,
          name: [b.firstName, b.lastName].filter(Boolean).join(" ") || null,
          phone: b.phone,
          city: b.city,
          country: b.country,
          postcode: b.postcode,
        }));
      if (contacts.length) {
        await db.insert(customerContact).values(contacts).onConflictDoNothing();
      }
      created += inserted.length;
    }

    opts.onProgress?.(scanned, created);
    const next = r.paging?.next;
    after = next ? (new URL(next).searchParams.get("after") ?? undefined) : undefined;
  } while (after && scanned < max);

  return { scanned, created };
}
