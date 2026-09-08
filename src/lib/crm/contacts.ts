/**
 * Manual contact creation + CSV import (§3). Until now customers could only be
 * born from a WooCommerce order sync; these helpers let staff add leads by hand
 * (one at a time, from a CSV, or from a live-chat visitor). Rows are inserted
 * into customer_metrics with source='manual' — the analytics recompute keeps
 * them and upgrades source to 'woo' if the email later appears in orders.
 */
import { eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { chatSessions, customerContact, customerMetrics, customerProfile } from "@/db/schema";
import { emailOrNull } from "@/lib/normalize";
import { CUSTOMER_TYPE_VALUES } from "@/lib/crm/constants";

/** Thrown when the email already has a customer_metrics row. */
export class ContactExistsError extends Error {
  status = 409;
  key: string;
  constructor(key: string) {
    super(`A customer with this email already exists (${key}).`);
    this.name = "ContactExistsError";
    this.key = key;
  }
}

const clean = (v?: string | null): string | null => {
  const t = (v ?? "").trim();
  return t || null;
};

/** Same shape the woo pipeline uses: trimmed + lowercased, must contain "@"
 * with no whitespace — now the shared strict `emailOrNull`. */
function keyFromEmail(email?: string | null): string | null {
  return emailOrNull(email);
}

export interface ManualContactInput {
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  phone?: string | null;
  company?: string | null;
  customerType?: string | null;
}

/**
 * Create a manual contact. Throws ContactExistsError (status 409, carries the
 * key) when the normalized email already has a customer_metrics row.
 * Returns the new customer key.
 */
export async function createManualContact(input: ManualContactInput, userId: number): Promise<string> {
  const key = keyFromEmail(input.email);
  if (!key) {
    const err = new Error("A valid email is required.");
    (err as Error & { status: number }).status = 400;
    throw err;
  }
  const db = await getDb();
  const [existing] = await db
    .select({ k: customerMetrics.customerKey })
    .from(customerMetrics)
    .where(eq(customerMetrics.customerKey, key))
    .limit(1);
  if (existing) throw new ContactExistsError(key);

  const firstName = clean(input.firstName);
  const lastName = clean(input.lastName);
  // onConflictDoNothing closes the TOCTOU window: if a concurrent request created
  // the same key between the SELECT above and here, our insert is a no-op and we
  // surface the clean ContactExistsError instead of a raw DB constraint error.
  const inserted = await db
    .insert(customerMetrics)
    .values({
      customerKey: key,
      source: "manual",
      email: key,
      firstName,
      lastName,
      lifecycleStage: "New",
      computedAt: new Date(),
    })
    .onConflictDoNothing({ target: customerMetrics.customerKey })
    .returning({ k: customerMetrics.customerKey });
  if (inserted.length === 0) throw new ContactExistsError(key);

  const phone = clean(input.phone);
  const company = clean(input.company);
  if (phone || company) {
    const name = [firstName, lastName].filter(Boolean).join(" ") || null;
    await db
      .insert(customerContact)
      .values({ customerKey: key, name, phone, company })
      .onConflictDoUpdate({
        target: customerContact.customerKey,
        set: { name, phone, company, updatedAt: new Date() },
      });
  }

  const customerType = clean(input.customerType);
  if (customerType && CUSTOMER_TYPE_VALUES.includes(customerType)) {
    await db
      .insert(customerProfile)
      .values({ customerKey: key, customerType, updatedBy: userId })
      .onConflictDoUpdate({
        target: customerProfile.customerKey,
        set: { customerType, updatedBy: userId, updatedAt: new Date() },
      });
  }

  return key;
}

export interface LeadInput {
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  phone?: string | null;
  company?: string | null;
}

/**
 * Upsert a contact from an inbound lead (landing-page form, etc.). Creates a
 * manual contact when the email is new; on an existing contact it FILLS BLANKS
 * ONLY — never overwrites a value already on file (a landing form shouldn't
 * clobber a richer CRM record). Returns the key and whether it was created.
 * Never throws ContactExistsError (unlike createManualContact).
 */
export async function upsertContactFromLead(input: LeadInput): Promise<{ key: string; created: boolean }> {
  const key = keyFromEmail(input.email);
  if (!key) {
    const err = new Error("A valid email is required.");
    (err as Error & { status: number }).status = 400;
    throw err;
  }
  const db = await getDb();
  const firstName = clean(input.firstName);
  const lastName = clean(input.lastName);
  const phone = clean(input.phone);
  const company = clean(input.company);

  const [existing] = await db
    .select({ k: customerMetrics.customerKey })
    .from(customerMetrics)
    .where(eq(customerMetrics.customerKey, key))
    .limit(1);

  let created = false;
  if (!existing) {
    // onConflictDoNothing closes the TOCTOU window (same reason as
    // createManualContact above). The sole caller is the PUBLIC landing form — the
    // likeliest place for two uncoordinated submits of the same new email (a
    // double-clicked button, a browser retry). Without this the loser's insert threw
    // the customerKey PK, submit.ts swallowed it, and `key` stayed null: the lead's
    // tag was never applied, so the tag_added welcome automation NEVER ENROLLED them
    // — while the visitor was still shown "thanks". A silently binned lead.
    const inserted = await db
      .insert(customerMetrics)
      .values({
        customerKey: key,
        source: "manual",
        email: key,
        firstName,
        lastName,
        lifecycleStage: "New",
        computedAt: new Date(),
      })
      .onConflictDoNothing({ target: customerMetrics.customerKey })
      .returning({ k: customerMetrics.customerKey });
    // Lost the race → the row exists now, so fall through and fill blanks as if we
    // had seen it on the SELECT. `created` stays false: the other request made it.
    created = inserted.length > 0;
    if (!created && (firstName || lastName)) {
      await db
        .update(customerMetrics)
        .set({
          firstName: sql`coalesce(${customerMetrics.firstName}, ${firstName})`,
          lastName: sql`coalesce(${customerMetrics.lastName}, ${lastName})`,
        })
        .where(eq(customerMetrics.customerKey, key));
    }
  } else if (firstName || lastName) {
    // Fill blank names only — COALESCE keeps any existing value.
    await db
      .update(customerMetrics)
      .set({
        firstName: sql`coalesce(${customerMetrics.firstName}, ${firstName})`,
        lastName: sql`coalesce(${customerMetrics.lastName}, ${lastName})`,
      })
      .where(eq(customerMetrics.customerKey, key));
  }

  if (phone || company) {
    const name = [firstName, lastName].filter(Boolean).join(" ") || null;
    // Insert when absent; on conflict fill blanks only (COALESCE the existing).
    await db
      .insert(customerContact)
      .values({ customerKey: key, name, phone, company })
      .onConflictDoUpdate({
        target: customerContact.customerKey,
        set: {
          name: sql`coalesce(${customerContact.name}, ${name})`,
          phone: sql`coalesce(${customerContact.phone}, ${phone})`,
          company: sql`coalesce(${customerContact.company}, ${company})`,
          updatedAt: new Date(),
        },
      });
  }

  return { key, created };
}

export interface RegisteredCustomerInput {
  email: string;
  firstName?: string | null;
  lastName?: string | null;
}

/**
 * Upsert a contact for a newly-REGISTERED WooCommerce customer (account created,
 * no order yet — pushed via the connector's `customer.created` event). Inserts a
 * `subscriber`-source customer_metrics row when the email is new; on an existing
 * row FILLS BLANK NAMES ONLY (never clobbers a richer record, e.g. an existing Woo
 * customer). `subscriber` is preserved by the analytics recompute and upgrades to
 * `woo` when the account later places a paid order. Never throws.
 */
export async function upsertRegisteredCustomer(
  input: RegisteredCustomerInput,
): Promise<{ key: string; created: boolean }> {
  const key = keyFromEmail(input.email);
  if (!key) return { key: "", created: false }; // no valid email → nothing to key on
  const db = await getDb();
  const firstName = clean(input.firstName);
  const lastName = clean(input.lastName);

  const inserted = await db
    .insert(customerMetrics)
    .values({
      customerKey: key,
      source: "subscriber",
      email: key,
      firstName,
      lastName,
      lifecycleStage: "New",
      computedAt: new Date(),
    })
    .onConflictDoNothing({ target: customerMetrics.customerKey })
    .returning({ k: customerMetrics.customerKey });
  const created = inserted.length > 0;
  if (!created && (firstName || lastName)) {
    await db
      .update(customerMetrics)
      .set({
        firstName: sql`coalesce(${customerMetrics.firstName}, ${firstName})`,
        lastName: sql`coalesce(${customerMetrics.lastName}, ${lastName})`,
      })
      .where(eq(customerMetrics.customerKey, key));
  }
  return { key, created };
}

export interface CsvContactRow {
  email?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  phone?: string | null;
  company?: string | null;
}

export interface CsvImportResult {
  created: number;
  skippedExisting: number;
  skippedInvalid: number;
}

/**
 * Bulk import contacts from CSV rows (already parsed client-side).
 * Invalid emails are skipped, duplicates within the file are collapsed
 * (first occurrence wins) and existing customers are left untouched.
 */
export async function importContactsCsv(rows: CsvContactRow[], userId: number): Promise<CsvImportResult> {
  void userId; // creation is attributed via the audit log at the API layer
  let skippedInvalid = 0;
  const byKey = new Map<string, CsvContactRow & { key: string }>();
  for (const row of rows) {
    const key = keyFromEmail(row?.email);
    if (!key) {
      skippedInvalid += 1;
      continue;
    }
    if (!byKey.has(key)) byKey.set(key, { ...row, key });
  }

  const candidates = [...byKey.values()];
  if (!candidates.length) return { created: 0, skippedExisting: 0, skippedInvalid };

  const db = await getDb();
  const existing = new Set<string>();
  // Chunk the IN lists so huge imports don't blow the parameter limit.
  const CHUNK = 500;
  for (let i = 0; i < candidates.length; i += CHUNK) {
    const keys = candidates.slice(i, i + CHUNK).map((c) => c.key);
    const found = await db
      .select({ k: customerMetrics.customerKey })
      .from(customerMetrics)
      .where(inArray(customerMetrics.customerKey, keys));
    for (const f of found) existing.add(f.k);
  }

  const toCreate = candidates.filter((c) => !existing.has(c.key));
  const now = new Date();
  let created = 0;
  for (let i = 0; i < toCreate.length; i += CHUNK) {
    const chunk = toCreate.slice(i, i + CHUNK);
    // onConflictDoNothing closes the TOCTOU between the existence SELECT above and
    // here: a key created concurrently (a lead-form submit, another import) would
    // otherwise throw a PK violation and abort the WHOLE chunk (losing up to
    // CHUNK-1 valid new contacts). Count actual inserts, not the candidate count.
    const insertedRows = await db
      .insert(customerMetrics)
      .values(
        chunk.map((c) => ({
          customerKey: c.key,
          source: "manual",
          email: c.key,
          firstName: clean(c.firstName),
          lastName: clean(c.lastName),
          lifecycleStage: "New",
          computedAt: now,
        })),
      )
      .onConflictDoNothing({ target: customerMetrics.customerKey })
      .returning({ k: customerMetrics.customerKey });
    created += insertedRows.length;
    const contacts = chunk
      .map((c) => {
        const phone = clean(c.phone);
        const company = clean(c.company);
        if (!phone && !company) return null;
        const name = [clean(c.firstName), clean(c.lastName)].filter(Boolean).join(" ") || null;
        return { customerKey: c.key, name, phone, company };
      })
      .filter((c): c is NonNullable<typeof c> => c !== null);
    if (contacts.length) {
      await db
        .insert(customerContact)
        .values(contacts)
        .onConflictDoNothing({ target: customerContact.customerKey });
    }
  }

  return { created, skippedExisting: existing.size, skippedInvalid };
}

/**
 * Link a live-chat session to a customer key (used after saving a chat visitor
 * as a contact, so the conversation surfaces in their Customer 360).
 */
export async function linkChatSessionToCustomer(sessionId: number, customerKey: string): Promise<void> {
  const db = await getDb();
  await db.update(chatSessions).set({ customerKey }).where(eq(chatSessions.id, sessionId));
}

/** True when a customer_metrics row exists for this (raw) email. */
export async function customerExistsForEmail(email?: string | null): Promise<boolean> {
  const key = keyFromEmail(email);
  if (!key) return false;
  const db = await getDb();
  const [row] = await db
    .select({ k: customerMetrics.customerKey })
    .from(customerMetrics)
    .where(eq(customerMetrics.customerKey, key))
    .limit(1);
  return Boolean(row);
}
