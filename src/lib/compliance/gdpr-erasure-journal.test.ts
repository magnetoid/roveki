// → src/lib/compliance/gdpr-erasure-journal.test.ts (audit C3, v0.5.127)
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * REGRESSION (audit C3): a backup restore is upsert-only, so replaying an archive
 * taken BEFORE a GDPR erasure silently resurrects that subject's PII — a
 * right-to-be-forgotten breach with no record it happened. gdprDelete now writes
 * a durable erasure journal, and the restore path re-applies every erasure
 * recorded after the archive's snapshot. This pins the journal + re-apply
 * mechanism (the Drive download/upsert glue around it is tested in backup/core).
 */

let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let gdpr: typeof import("@/lib/compliance/gdpr");

const KEY = "forget-me@example.com";

async function seedContactWithPii(key: string) {
  await db.insert(schema.customerMetrics).values({ customerKey: key, email: key, source: "manual" });
  await db.insert(schema.notes).values({ customerKey: key, authorId: 1, body: "sensitive note" });
}

async function noteCount(key: string) {
  const rows = await db.select().from(schema.notes).where(eq(schema.notes.customerKey, key));
  return rows.length;
}

let eq: typeof import("drizzle-orm").eq;

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  gdpr = await import("@/lib/compliance/gdpr");
  ({ eq } = await import("drizzle-orm"));
});
after(teardownTestDb);
beforeEach(resetTestDb);

test("gdprDelete erases PII AND writes one journal row", async () => {
  await seedContactWithPii(KEY);
  const out = await gdpr.gdprDelete(KEY, { erasedByUserId: 7 });
  assert.equal(out.notes, 1, "the note was deleted");
  assert.equal(await noteCount(KEY), 0);
  const journal = await db.select().from(schema.gdprErasures);
  assert.equal(journal.length, 1, "one erasure journalled");
  assert.equal(journal[0].customerKey, KEY);
  assert.equal(journal[0].erasedByUserId, 7);
  assert.equal((journal[0].rowCounts as Record<string, number>).notes, 1);
});

test("erasuresSince returns only erasures AFTER the snapshot boundary", async () => {
  await seedContactWithPii(KEY);
  await gdpr.gdprDelete(KEY, { erasedByUserId: 1 });
  // Boundary just before now → the erasure counts as at-risk.
  const before = new Date(Date.now() - 60_000);
  const at = await gdpr.erasuresSince(before);
  assert.equal(at.length, 1);
  assert.equal(at[0].customerKey, KEY);
  // Boundary in the future → nothing at risk.
  const future = new Date(Date.now() + 60_000);
  assert.equal((await gdpr.erasuresSince(future)).length, 0);
});

test("re-applying an erasure (journal:false) re-erases resurrected PII without a duplicate journal row", async () => {
  await seedContactWithPii(KEY);
  await gdpr.gdprDelete(KEY, { erasedByUserId: 1 });
  assert.equal(await noteCount(KEY), 0);

  // Simulate a restore resurrecting the subject's PII from an old archive.
  await db.insert(schema.notes).values({ customerKey: KEY, authorId: 1, body: "resurrected note" });
  assert.equal(await noteCount(KEY), 1, "restore brought the PII back");

  // The restore path re-applies journalled erasures with journal:false.
  const at = await gdpr.erasuresSince(new Date(Date.now() - 60_000));
  for (const e of at) await gdpr.gdprDelete(e.customerKey, { erasedByUserId: e.erasedByUserId, journal: false });

  assert.equal(await noteCount(KEY), 0, "resurrected PII erased again");
  const journal = await db.select().from(schema.gdprErasures);
  assert.equal(journal.length, 1, "no duplicate journal row from the re-apply");
});
