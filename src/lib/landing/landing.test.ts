import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { normalizeSlug, SLUG_RE } from "./types";

test("slug: normalizeSlug + SLUG_RE (pure)", () => {
  assert.equal(normalizeSlug("  Summer SALE 2026!! "), "summer-sale-2026");
  assert.equal(normalizeSlug("---weird__slug---"), "weird-slug");
  assert.ok(SLUG_RE.test("summer-sale"));
  assert.ok(SLUG_RE.test("a"));
  assert.ok(!SLUG_RE.test("-lead"));
  assert.ok(!SLUG_RE.test("lead-"));
  assert.ok(!SLUG_RE.test("Bad Slug"));
});

// DB tests run against the REAL migrated schema via the shared fixture — no
// hand-rolled DDL. `pg` is the raw PGlite handle for seeding/inspection.
let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let contacts: typeof import("../crm/contacts");
let submit: typeof import("./submit");

before(async () => {
  ({ pg } = await installTestDb());
  await pg.query("SET TIME ZONE 'UTC'");
  // Install the DB holder BEFORE importing the modules under test — their
  // getClient()/getDb() calls capture globalThis.__rovekiDb at import time.
  contacts = await import("../crm/contacts");
  submit = await import("./submit");
});

beforeEach(async () => {
  await resetTestDb();
  // submit.ts resolves the activity-note author + notify targets from `users`;
  // the real schema requires email/emailNormalized/passwordHash (NOT NULL).
  await pg.query(
    `INSERT INTO users (email, email_normalized, password_hash, role, active)
     VALUES ('admin@x.com', 'admin@x.com', 'x:y', 'admin', true)`,
  );
});

after(teardownTestDb);

test("upsertContactFromLead creates a new contact and normalizes the email", async () => {
  const r = await contacts.upsertContactFromLead({ email: "  New@X.com ", firstName: "New", company: "Acme" });
  assert.equal(r.created, true);
  assert.equal(r.key, "new@x.com");
  const m = await pg.query("SELECT source, first_name, lifecycle_stage FROM customer_metrics WHERE customer_key = 'new@x.com'");
  assert.equal((m.rows[0] as { source: string }).source, "manual");
  const c = await pg.query("SELECT company FROM customer_contact WHERE customer_key = 'new@x.com'");
  assert.equal((c.rows[0] as { company: string }).company, "Acme");
});

test("upsertContactFromLead fills blanks only — never overwrites existing values", async () => {
  await pg.query(`INSERT INTO customer_metrics (customer_key, source, email, first_name) VALUES ('ann@x.com','woo','ann@x.com','Ann')`);
  await pg.query(`INSERT INTO customer_contact (customer_key, company) VALUES ('ann@x.com','Original Ltd')`);
  const r = await contacts.upsertContactFromLead({ email: "ann@x.com", firstName: "SHOULD-NOT-WIN", lastName: "Jones", company: "SHOULD-NOT-WIN", phone: "0700" });
  assert.equal(r.created, false);
  const m = await pg.query("SELECT first_name, last_name, source FROM customer_metrics WHERE customer_key = 'ann@x.com'");
  const row = m.rows[0] as { first_name: string; last_name: string | null; source: string };
  assert.equal(row.first_name, "Ann", "existing first name preserved");
  assert.equal(row.last_name, "Jones", "blank last name filled");
  assert.equal(row.source, "woo", "source untouched");
  const c = await pg.query("SELECT company, phone FROM customer_contact WHERE customer_key = 'ann@x.com'");
  const cc = c.rows[0] as { company: string; phone: string | null };
  assert.equal(cc.company, "Original Ltd", "existing company preserved");
  assert.equal(cc.phone, "0700", "blank phone filled");
});

test("processLandingSubmission records the lead + consent, upserts the contact, tags + counts", async () => {
  const form = { enabled: true, tag: "", consentText: "I agree to marketing.", consentRequired: true, successMessage: "Cheers!", notify: "none" };
  await pg.query(`INSERT INTO landing_pages (name, slug, status, html, form, created_by) VALUES ('Promo','promo','published','<h1>x</h1>', $1, 1)`, [JSON.stringify(form)]);
  const [page] = (await pg.query(`SELECT * FROM landing_pages WHERE slug = 'promo'`)).rows as [Record<string, unknown>];

  const res = await submit.processLandingSubmission(page as never, {
    email: "Lead@Site.com",
    name: "Lead Person",
    company: "LeadCo",
    consent: true,
    sourceUrl: "https://x/p/promo?utm_source=fb",
    utm: { utm_source: "fb" },
    ip: "1.2.3.4",
    userAgent: "UA",
  });
  assert.equal(res.message, "Cheers!");

  const sub = await pg.query("SELECT customer_key, consent_given, consent_text FROM landing_submissions WHERE page_id = $1", [page.id]);
  const s = sub.rows[0] as { customer_key: string; consent_given: boolean; consent_text: string };
  assert.equal(s.customer_key, "lead@site.com", "submission backfilled with the resolved key");
  assert.equal(s.consent_given, true);
  assert.equal(s.consent_text, "I agree to marketing.", "consent text snapshotted");

  const contact = await pg.query("SELECT count(*)::int AS n FROM customer_metrics WHERE customer_key = 'lead@site.com'");
  assert.equal((contact.rows[0] as { n: number }).n, 1, "contact upserted");
  const tag = await pg.query("SELECT tag FROM customer_tags WHERE customer_key = 'lead@site.com'");
  assert.equal((tag.rows[0] as { tag: string }).tag, "Landing: Promo", "default page tag applied");
  const count = await pg.query("SELECT submission_count FROM landing_pages WHERE id = $1", [page.id]);
  assert.equal((count.rows[0] as { submission_count: number }).submission_count, 1);
  const ev = await pg.query("SELECT count(*)::int AS n FROM tracking_events WHERE type = 'landing_submit'");
  assert.equal((ev.rows[0] as { n: number }).n, 1);
});
