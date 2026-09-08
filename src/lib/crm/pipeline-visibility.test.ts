import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * A DEAL TITLE IS PIPELINE DATA WHEREVER IT APPEARS.
 *
 * /pipeline and /deals/[id] are sales-and-above; a support seat gets
 * AccessDenied. But two pages that surface deal titles carry no minimum at all
 * and support reaches both: the Calendar's "expected close" leg, and the Notes
 * list, which labels a note on a deal with that deal's title. Titles here read
 * like "Harley St Clinic — 200u restock", so the leak is the customer, the
 * value context and the existence of the pipeline.
 *
 * Neither leg consulted the Deals plugin switch either, so the titles kept
 * flowing after an admin turned Deals off, while /pipeline correctly showed the
 * plugin-disabled page.
 *
 * NOT an ownership rule. GET /api/deals returns every deal to any sales seat by
 * design — listBoardDeals has no where clause, and the board shows colleagues'
 * deals on purpose. So the question here is whether the viewer may see the
 * pipeline AT ALL, and filtering per-deal would contradict the page these
 * entries link to.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let calendar: typeof import("@/lib/calendar/calendar");
let notes: typeof import("./notes");

before(async () => {
  ({ pg } = await installTestDb());
  calendar = await import("@/lib/calendar/calendar");
  notes = await import("./notes");
});
after(teardownTestDb);
beforeEach(resetTestDb);

const TITLE = "Harley St Clinic — 200u Profhilo restock";
const FROM = new Date("2026-08-01T00:00:00Z");
const TO = new Date("2026-09-01T00:00:00Z");

async function seedDealAndNote() {
  await pg.query(
    `INSERT INTO users (id, email, email_normalized, password_hash, name, role, active)
     VALUES (1, 'a@x.com', 'a@x.com', 'x', 'Admin', 'admin', true)`,
  );
  await pg.query(
    `INSERT INTO deals (id, title, stage, owner_id, created_by, expected_close_at)
     VALUES (1, $1, 'proposal', 1, 1, '2026-08-14T12:00:00Z')`,
    [TITLE],
  );
  await pg.query(
    `INSERT INTO notes (id, type, body, entity_type, entity_id, author_id, is_private)
     VALUES (1, 'note', 'Chased them today', 'deal', '1', 1, false)`,
  );
}

test("a SUPPORT seat sees no deal titles on the calendar", async () => {
  await seedDealAndNote();
  const events = await calendar.getCalendarEvents({
    from: FROM,
    to: TO,
    viewer: { userId: 2, isAdmin: false, role: "support" },
  });
  assert.deepEqual(
    events.filter((e) => e.kind === "deal"),
    [],
    "the Pipeline page refuses this role — the calendar must not hand it the same data",
  );
});

test("a SUPPORT seat sees the note but not the deal it is about", async () => {
  await seedDealAndNote();
  const [note] = await notes.listAllNotes({ userId: 2, isAdmin: false, role: "support" }, {});
  assert.ok(note, "the note itself is still theirs to see");
  assert.equal(note.entity?.label, "Deal #1", `expected the fallback label, got ${note.entity?.label}`);
  assert.ok(
    !JSON.stringify(note).includes("Harley"),
    "the customer's name must not travel in any field of the payload",
  );
});

test("SALES still sees both — the gate is role, not ownership", async () => {
  // The other direction, and the one that would be easy to overshoot. This deal
  // is owned by user 1; the viewer is user 2. A sales seat sees colleagues'
  // deals on the board, so it must see them here too.
  await seedDealAndNote();
  const events = await calendar.getCalendarEvents({
    from: FROM,
    to: TO,
    viewer: { userId: 2, isAdmin: false, role: "sales" },
  });
  assert.equal(events.filter((e) => e.kind === "deal").length, 1);
  assert.equal(events.find((e) => e.kind === "deal")?.title, TITLE);

  const [note] = await notes.listAllNotes({ userId: 2, isAdmin: false, role: "sales" }, {});
  assert.equal(note.entity?.label, TITLE);
});
