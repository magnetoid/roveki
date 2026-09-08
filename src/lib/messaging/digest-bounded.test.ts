import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { installFetchStub, restoreFetch, type FetchStub } from "@/lib/test/fetch-stub";

/**
 * THE DAILY DIGEST MUST BE READABLE.
 *
 * It rendered one <li> per open task with no limit. Upstream, the task
 * generator saturated instead of rolling, so in production this email had
 * grown to 2,001 list items for one recipient, under the subject
 * "2001 overdue · 200 due today". Nobody opens that twice, and most mail
 * clients clip it anyway — so the one surface that was supposed to bring work
 * to a person's attention had become the surface that guaranteed they ignored
 * it.
 *
 * The generator is bounded now. This is the independent belt: even if some
 * future rule floods the task table again, the email stays a summary. Asserted
 * against the real HTML that goes to the provider, not against the helper.
 */

let notifications: typeof import("@/lib/messaging/notifications");
let settings: typeof import("@/lib/settings");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let stub: FetchStub;
let userId: number;

const OVERDUE = 300;

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  settings = await import("@/lib/settings");
  notifications = await import("@/lib/messaging/notifications");
});
after(async () => {
  restoreFetch();
  await teardownTestDb();
});

beforeEach(async () => {
  await resetTestDb();
  stub = installFetchStub([{ match: /api\.resend\.com\/emails/, reply: { json: { id: "email_1" } } }]);
  await settings.mergeCredentials({ resendApiKey: "re_test", resendFrom: "crm@test.dev" });
  const [user] = await db
    .insert(schema.users)
    .values({
      email: "rep@test.dev",
      emailNormalized: "rep@test.dev",
      name: "Rep",
      role: "sales",
      passwordHash: "x",
    })
    .returning({ id: schema.users.id });
  userId = user.id;

  await db.insert(schema.tasks).values(
    Array.from({ length: OVERDUE }, (_, i) => ({
      customerKey: `c${i}@x.com`,
      title: `Chase the reorder ${i}`,
      status: "open",
      assignedUserId: userId,
      dueAt: new Date(Date.now() - 86_400_000),
      createdBy: userId,
    })),
  );
});

/** The HTML actually handed to the provider. */
async function sentHtml(): Promise<string> {
  const r = await notifications.runDueDigests();
  assert.equal(r.sent, 1, "the digest should have been sent");
  const send = stub.calls.find((c) => /resend\.com\/emails/.test(c.url));
  assert.ok(send, "no send reached the provider");
  return String((send.body as { html?: string }).html ?? "");
}

test("a huge backlog produces a SHORT email, not one line per task", async () => {
  const html = await sentHtml();
  const items = (html.match(/<li/g) ?? []).length;
  assert.ok(
    items <= 20,
    `the digest listed ${items} items for ${OVERDUE} tasks — it is supposed to summarise, not enumerate`,
  );
});

test("the count is still honest, and the remainder is acknowledged", async () => {
  const html = await sentHtml();
  // The full number must survive in the heading — truncating the list must not
  // quietly understate the work.
  assert.match(html, new RegExp(`Overdue \\(${OVERDUE}\\)`), "the true total must still be stated");
  assert.match(html, /and \d+ more/, "the untold remainder must be acknowledged, not silently dropped");
  const more = Number(/and (\d+) more/.exec(html)?.[1]);
  const shown = (html.match(/<li>/g) ?? []).length; // the "…and N more" li has no plain <li>
  assert.equal(shown + more, OVERDUE, `${shown} shown + ${more} more should account for all ${OVERDUE}`);
});

test("a small list is not truncated and says nothing about a remainder", async () => {
  // The bound must not fire when it isn't needed — an ordinary day's digest
  // should look exactly as it always did.
  await db.delete(schema.tasks);
  await db.insert(schema.tasks).values(
    Array.from({ length: 3 }, (_, i) => ({
      customerKey: `s${i}@x.com`,
      title: `Small ${i}`,
      status: "open",
      assignedUserId: userId,
      dueAt: new Date(Date.now() - 86_400_000),
      createdBy: userId,
    })),
  );
  const html = await sentHtml();
  assert.equal((html.match(/<li>/g) ?? []).length, 3);
  assert.doesNotMatch(html, /more/);
});
