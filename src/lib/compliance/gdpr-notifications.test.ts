import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Deep sweep 2026-08-01: staff bell notifications hold real customer PII —
 * "New email from Jane Doe" as the title, 140 characters of what she actually
 * wrote as the body, and her percent-encoded address in the href (the exact form
 * the error_logs redaction goes to lengths to scrub). The table had no
 * customer_key, so:
 *
 *   - every sweep in gdprDelete missed it (they all key on customer_key),
 *   - gdprExport never disclosed it, so the Art. 15 response was incomplete,
 *   - and the schema-driven characterization test could not see it either — it
 *     enumerates information_schema for customer_key columns, so a table without
 *     one is invisible to the very check written to catch this class,
 *   - and nothing ever deleted the rows except a user clearing their own bell.
 *
 * That is the third instance of one class in a day (store_events, document
 * blobs, this). The column added in v0.5.230 is what folds this table into the
 * automatic coverage instead of relying on someone remembering it.
 */

const SUBJECT = "notifsubject@example.com";
const BYSTANDER = "notifbystander@example.com";

let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let gdpr: typeof import("./gdpr");
let notify: typeof import("@/lib/messaging/notify");

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  gdpr = await import("./gdpr");
  notify = await import("@/lib/messaging/notify");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  // notify() only writes rows for ACTIVE users, so the recipients must exist.
  await db.insert(schema.users).values([
    { id: 1, email: "rep@shop.dev", emailNormalized: "rep@shop.dev", passwordHash: "x", name: "Rep", role: "sales", active: true },
    { id: 2, email: "other@shop.dev", emailNormalized: "other@shop.dev", passwordHash: "x", name: "Other", role: "sales", active: true },
  ]);
});

const rows = async () => db.select().from(schema.notifications);

test("a notification about the subject is erased with them", async () => {
  await notify.notify([1], {
    type: "inbound_message",
    title: `New email from ${SUBJECT}`,
    body: "my rash got worse after the last treatment",
    href: `/contacts/${encodeURIComponent(SUBJECT)}`,
  });
  await notify.notify([1], {
    type: "inbound_message",
    title: `New email from ${BYSTANDER}`,
    href: `/contacts/${encodeURIComponent(BYSTANDER)}`,
  });
  assert.equal((await rows()).length, 2);

  const out = await gdpr.gdprDelete(SUBJECT);
  const left = await rows();
  assert.equal(left.length, 1, "only the bystander's notification survives");
  assert.equal(left[0]!.customerKey, BYSTANDER);
  assert.ok((out.notifications ?? 0) >= 1, "and the erasure report counts it");
});

test("the customer is derived from the href when the emitter doesn't say", async () => {
  // Every existing emitter passes an href and no `about`. If the derivation
  // failed, they would all keep writing NULL and the erasure would still miss
  // them — the fix would be inert exactly where it matters most.
  await notify.notify([1], {
    type: "inbound_message",
    title: "New email",
    href: `/contacts/${encodeURIComponent(SUBJECT)}`,
  });
  const [row] = await rows();
  assert.equal(row!.customerKey, SUBJECT);
});

test("notifications about nobody keep a null key and survive an erasure", async () => {
  await notify.notify([1], { type: "backup_done", title: "Backup finished", href: "/admin/backups" });
  await gdpr.gdprDelete(SUBJECT);
  const left = await rows();
  assert.equal(left.length, 1, "an operational notification is not personal data");
  assert.equal(left[0]!.customerKey, null);
});

test("LEGACY rows written before the column existed are still erased, by href", async () => {
  // The column is new; every notification already in production has NULL there
  // and only the href to identify it. If the sweep relied on customer_key alone
  // the fix would clear nothing that already exists — which is all of it.
  await db.insert(schema.notifications).values([
    {
      userId: 1,
      type: "inbound_message",
      title: `New email from ${SUBJECT}`,
      body: "her words",
      href: `/contacts/${encodeURIComponent(SUBJECT)}`,
      customerKey: null,
    },
    {
      userId: 2,
      type: "inbound_message",
      title: `New email from ${BYSTANDER}`,
      href: `/contacts/${encodeURIComponent(BYSTANDER)}`,
      customerKey: null,
    },
  ]);

  await gdpr.gdprDelete(SUBJECT);
  const left = await rows();
  assert.equal(left.length, 1, "the legacy row for the subject is gone");
  assert.ok(left[0]!.href!.includes(encodeURIComponent(BYSTANDER)), "the bystander's is untouched");
});

test("the encoded '@' is not treated as a LIKE wildcard", async () => {
  // Regression, and the sharpest kind: the first version of this sweep built a
  // LIKE pattern out of the percent-ENCODED key, so `jane@x.com` became
  // `jane%40x.com` and that `%` matched ANYTHING. The pattern read as
  // `/contacts/jane<anything>40x.com/<anything>` — so erasing one person could
  // delete a different person's notifications. It shipped with a comment
  // asserting the opposite.
  //
  // `janeXXX40x.com` is a real, different address that the unescaped pattern
  // matched and the escaped one must not.
  const collateral = "janeQQQ40x.com";
  await db.insert(schema.notifications).values([
    {
      userId: 1,
      type: "inbound_message",
      title: "Someone else entirely",
      href: `/contacts/${encodeURIComponent(collateral)}/notes`,
      customerKey: null,
    },
    {
      userId: 1,
      type: "inbound_message",
      title: "the subject, on a sub-path",
      href: `/contacts/${encodeURIComponent("jane@x.com")}/notes`,
      customerKey: null,
    },
  ]);

  await gdpr.gdprDelete("jane@x.com");
  const left = await rows();
  assert.equal(left.length, 1, "the subject's sub-path row goes, the lookalike stays");
  assert.equal(left[0]!.title, "Someone else entirely", "erasing one person must never touch another's");
});

test("a longer address that merely CONTAINS the subject's is not swept", async () => {
  // '/contacts/jane%40x.com' must not match '/contacts/jane%40x.com.au'. A bare
  // LIKE '%needle%' would erase a different person's notifications.
  const lookalike = `${SUBJECT}.au`;
  await db.insert(schema.notifications).values({
    userId: 1,
    type: "inbound_message",
    title: "New email",
    href: `/contacts/${encodeURIComponent(lookalike)}`,
    customerKey: null,
  });
  await gdpr.gdprDelete(SUBJECT);
  assert.equal((await rows()).length, 1, "the lookalike address survives");
});

test("the export discloses notifications about the subject", async () => {
  await notify.notify([1], {
    type: "inbound_message",
    title: `New email from ${SUBJECT}`,
    body: "my rash got worse after the last treatment",
    href: `/contacts/${encodeURIComponent(SUBJECT)}`,
  });
  const out = (await gdpr.gdprExport(SUBJECT)) as Record<string, unknown[]>;
  assert.equal(out.notifications?.length, 1, "Art. 15 covers what a colleague was told about them");
  const n = out.notifications![0] as { body: string };
  assert.match(n.body, /rash/, "including the excerpt of their own message");
});

test("the export reaches the same LEGACY rows the erasure deletes", async () => {
  // export ⊇ erasure — the rule this file states in six comments, and the one
  // place it stopped holding. gdprDelete grew an href sweep for rows written
  // before notifications.customer_key existed; gdprExport went on reading
  // customer_key alone. So a subject-access request disclosed strictly less than
  // the app would delete on the very next request from the same person: they
  // were shown nothing, then it was destroyed.
  //
  // Both sides now share one predicate, so they cannot drift apart again.
  await db.insert(schema.notifications).values([
    {
      userId: 1,
      type: "inbound_message",
      title: `New email from ${SUBJECT}`,
      body: "written before the column existed",
      href: `/contacts/${encodeURIComponent(SUBJECT)}`,
      customerKey: null,
    },
    {
      userId: 1,
      type: "inbound_message",
      title: "on a sub-path",
      body: "also theirs",
      href: `/contacts/${encodeURIComponent(SUBJECT)}/notes`,
      customerKey: null,
    },
    {
      userId: 2,
      type: "inbound_message",
      title: "somebody else",
      href: `/contacts/${encodeURIComponent(BYSTANDER)}`,
      customerKey: null,
    },
  ]);

  const out = (await gdpr.gdprExport(SUBJECT)) as Record<string, unknown[]>;
  assert.equal(out.notifications?.length, 2, "both legacy rows are disclosed");
  const titles = (out.notifications as { title: string }[]).map((n) => n.title);
  assert.ok(!titles.includes("somebody else"), "and nobody else's — the wildcard escaping applies here too");

  // The count the export discloses and the count the erasure removes must match.
  const before = (await rows()).length;
  await gdpr.gdprDelete(SUBJECT);
  assert.equal(before - (await rows()).length, out.notifications!.length, "disclosed exactly what was deleted");
});

test("purge drops rows past the retention window and keeps recent ones", async () => {
  const old = new Date(Date.now() - (notify.NOTIFICATION_RETENTION_DAYS + 1) * 86_400_000);
  await db.insert(schema.notifications).values([
    { userId: 1, type: "inbound_message", title: "ancient", createdAt: old },
    { userId: 1, type: "inbound_message", title: "recent" },
  ]);
  const n = await notify.purgeOldNotifications();
  assert.equal(n, 1);
  const left = await rows();
  assert.equal(left.length, 1);
  assert.equal(left[0]!.title, "recent");
});
