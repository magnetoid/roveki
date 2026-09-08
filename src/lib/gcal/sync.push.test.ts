// → src/lib/gcal/sync.push.test.ts (audit #7)
import { test, before, beforeEach, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * REGRESSION (#7): the CRM→Google calendar PUSH inserted a new event with no
 * idempotency key, so a crash between the insert and the id-save (or a concurrent
 * sync run) re-inserted and DUPLICATED the event in both Google and the CRM. The
 * push now gives each new event a DETERMINISTIC id (crmev<rowId>); a re-insert
 * hits Google's 409 (already exists) and is adopted instead of duplicated.
 */

const CAL_EVENTS_SCOPE = "https://www.googleapis.com/auth/calendar.events";

let sync: typeof import("./sync");
let crypto: typeof import("@/lib/crypto");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let userId: number;
let realFetch: typeof globalThis.fetch;
const posts: { url: string; body: unknown }[] = [];

async function seedAccount() {
  await db.insert(schema.googleCalendarAccounts).values({
    userId,
    refreshTokenEnc: crypto.encryptSecret("refresh"),
    accessTokenEnc: crypto.encryptSecret("live-token"),
    accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
    scopes: CAL_EVENTS_SCOPE,
    calendarId: "primary",
    active: true,
  });
}

async function seedCrmEvent() {
  const [row] = await db
    .insert(schema.calendarEvents)
    .values({
      title: "Team meeting",
      ownerId: userId,
      createdBy: userId,
      source: "crm",
      startsAt: new Date(Date.now() + 86_400_000),
    })
    .returning({ id: schema.calendarEvents.id });
  return row.id;
}

/** Route GET list → empty (+ sync token); POST insert → the given status/body. */
function stubGoogle(insert: { status: number; body: unknown }) {
  posts.length = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (/\/calendars\/primary\/events/.test(url)) {
      if (method === "POST") {
        let body: unknown = null;
        try { body = JSON.parse(String(init?.body ?? "")); } catch { /* ignore */ }
        posts.push({ url, body });
        return new Response(JSON.stringify(insert.body), { status: insert.status });
      }
      // GET list → nothing to pull, hand back a sync token so the pull completes.
      return new Response(JSON.stringify({ items: [], nextSyncToken: "tok1" }), { status: 200 });
    }
    return realFetch(input as never, init);
  }) as typeof fetch;
}

before(async () => {
  process.env.AUTH_SECRET = "test-secret-for-gcal-push";
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  crypto = await import("@/lib/crypto");
  sync = await import("./sync");
  realFetch = globalThis.fetch;
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  const [u] = await db
    .insert(schema.users)
    .values({ email: "c@staff.dev", emailNormalized: "c@staff.dev", name: "C", role: "sales", passwordHash: "x" })
    .returning({ id: schema.users.id });
  userId = u.id;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("#7: a new event is pushed with a deterministic id (crmev<rowId>)", async () => {
  await seedAccount();
  const id = await seedCrmEvent();
  stubGoogle({ status: 200, body: { id: `crmev${id}` } });

  await sync.syncUserCalendar(userId);

  assert.equal(posts.length, 1, "exactly one insert");
  assert.equal((posts[0].body as { id?: string }).id, `crmev${id}`, "insert carries the deterministic id");
  const { eq } = await import("drizzle-orm");
  const [row] = await db.select().from(schema.calendarEvents).where(eq(schema.calendarEvents.id, id));
  assert.equal(row.googleEventId, `crmev${id}`, "mapping saved");
});

test("#7: a 409 (id already exists) is adopted, not duplicated", async () => {
  await seedAccount();
  const id = await seedCrmEvent();
  // Simulate the crash aftermath: the deterministic id already exists in Google.
  stubGoogle({ status: 409, body: { error: { message: "duplicate" } } });

  await sync.syncUserCalendar(userId);

  const { eq } = await import("drizzle-orm");
  const [row] = await db.select().from(schema.calendarEvents).where(eq(schema.calendarEvents.id, id));
  assert.equal(row.googleEventId, `crmev${id}`, "adopted the existing event id instead of erroring");
  const rows = await db.select().from(schema.calendarEvents);
  assert.equal(rows.length, 1, "no duplicate CRM row");
});
