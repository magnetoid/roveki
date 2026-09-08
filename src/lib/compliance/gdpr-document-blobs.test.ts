import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Deep sweep 2026-08-01: erasing a customer deleted their `documents` ROWS but
 * left the uploaded FILES in Blob storage — and since the row held the only
 * `url`/`pathname` we ever stored, nothing could reach the file again to delete
 * it. An identity scan therefore outlived the erasure permanently, with the
 * subject's email in the blob pathname (`customers/<email>/…`), while the route
 * audited the erasure as complete.
 *
 * The load-bearing detail is ORDERING: the URLs must be read BEFORE the
 * CRM_TABLES loop deletes the rows. A refactor that moves the collection after
 * the loop silently reverts to deleting nothing — it would still pass a test
 * that only checked "erasure succeeded", which is why this asserts on the URLs
 * actually handed to the blob client.
 */

const SUBJECT = "blobsubject@example.com";
const BYSTANDER = "blobbystander@example.com";

let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let gdpr: typeof import("./gdpr");
const deleted: string[] = [];
let tokenBefore: string | undefined;

before(async () => {
  tokenBefore = process.env.BLOB_READ_WRITE_TOKEN;
  process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_test"; // makes blobConfigured() true
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  gdpr = await import("./gdpr");
  gdpr.__setBlobDelete(async (url: string) => {
    deleted.push(url);
  });
});
after(async () => {
  if (tokenBefore === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
  else process.env.BLOB_READ_WRITE_TOKEN = tokenBefore;
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTestDb();
  deleted.length = 0;
  await db.insert(schema.documents).values([
    { customerKey: SUBJECT, filename: "id-scan.pdf", url: `https://blob.test/customers/${encodeURIComponent(SUBJECT)}/id-scan.pdf` },
    { customerKey: SUBJECT, filename: "contract.pdf", url: `https://blob.test/customers/${encodeURIComponent(SUBJECT)}/contract.pdf` },
    { customerKey: BYSTANDER, filename: "theirs.pdf", url: `https://blob.test/customers/${encodeURIComponent(BYSTANDER)}/theirs.pdf` },
  ]);
});

test("erasure deletes the FILES, not just the rows that point at them", async () => {
  const out = await gdpr.gdprDelete(SUBJECT);

  assert.equal(deleted.length, 2, "both of the subject's uploaded files must be deleted from Blob storage");
  assert.ok(deleted.every((u) => u.includes(encodeURIComponent(SUBJECT))), "only the subject's files");
  assert.equal(out.document_files, 2, "the erasure report must say how many files went");
  assert.equal(out.documents, 2, "and the rows too");
});

test("a bystander's files are untouched", async () => {
  await gdpr.gdprDelete(SUBJECT);
  assert.ok(
    !deleted.some((u) => u.includes(encodeURIComponent(BYSTANDER))),
    "erasing one person must never delete another person's uploads",
  );
  const rows = await db.select().from(schema.documents);
  assert.equal(rows.length, 1, "the bystander keeps their document row");
});

test("erasing someone with no documents is a clean no-op", async () => {
  const out = await gdpr.gdprDelete("nobody@example.com");
  assert.equal(deleted.length, 0);
  assert.equal(out.document_files, 0);
});
