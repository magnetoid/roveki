import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Debug sweep 2026-07-29 (U11): the error log holds PII — a message like
 * "[omnisend] push failed for jane@x.com", a breadcrumb carrying her name — but
 * its rows have no customer_key, so every sweep in gdprDelete missed them. A
 * recurring fingerprint also keeps refreshing last_seen_at, so such a row never
 * ages out of the 90-day purge either: the subject's email would outlive their
 * erasure indefinitely.
 *
 * Erasure REDACTS rather than deletes: the defect a row records isn't personal
 * data, and deleting it would blind the error log for everyone else.
 */

const SUBJECT = "jane@example.com";
const OTHER = "someone.else@example.com";

let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let gdpr: typeof import("@/lib/compliance/gdpr");

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  gdpr = await import("@/lib/compliance/gdpr");
});
after(teardownTestDb);
beforeEach(resetTestDb);

test("gdprDelete scrubs the subject's PII out of error_logs, leaving the defect", async () => {
  await db.insert(schema.customerContact).values({ customerKey: SUBJECT, name: "Jane" });
  const encoded = encodeURIComponent(SUBJECT); // jane%40example.com
  await db.insert(schema.errorLogs).values([
    {
      fingerprint: "aaa",
      source: "console",
      message: `[omnisend] push failed for ${SUBJECT}`,
      stack: `at push (${SUBJECT})`,
      breadcrumbs: [{ t: 1, type: "click", msg: `profile ${SUBJECT}` }],
      meta: { email: SUBJECT },
    },
    // A CLIENT error row: the email arrives percent-encoded in the pathname, which
    // is the form it actually takes most often.
    {
      fingerprint: "ccc",
      source: "client",
      message: "Cannot read properties of undefined",
      page: `/contacts/${encoded}`,
      breadcrumbs: [{ t: 1, type: "fetch", msg: `500 GET /api/contacts/${encoded}/notes` }],
    },
    { fingerprint: "bbb", source: "console", message: `[omnisend] push failed for ${OTHER}` },
  ]);

  const counts = await gdpr.gdprDelete(SUBJECT);
  assert.equal(counts.error_logs, 2, "both the plain and the URL-encoded rows are touched");

  const rows = await db.select().from(schema.errorLogs);
  const mine = rows.find((r) => r.fingerprint === "aaa")!;
  const client = rows.find((r) => r.fingerprint === "ccc")!;
  const theirs = rows.find((r) => r.fingerprint === "bbb")!;

  assert.ok(!mine.message.includes(SUBJECT), "email gone from the message");
  assert.ok(mine.message.includes("[omnisend] push failed"), "the defect itself survives");
  assert.ok(!(mine.stack ?? "").includes(SUBJECT), "email gone from the stack");
  assert.ok(!JSON.stringify(mine.breadcrumbs).includes(SUBJECT), "email gone from breadcrumbs");
  assert.ok(!JSON.stringify(mine.meta).includes(SUBJECT), "email gone from meta");

  assert.ok(!(client.page ?? "").includes(encoded), "URL-encoded email gone from the page path");
  assert.ok(!JSON.stringify(client.breadcrumbs).includes(encoded), "and from the breadcrumb trail");
  assert.equal(client.message, "Cannot read properties of undefined", "the defect itself survives");

  assert.equal(rows.length, 3, "rows are redacted, never deleted");
  assert.ok(theirs.message.includes(OTHER), "another person's row is untouched");
});
