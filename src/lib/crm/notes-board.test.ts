import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * THE NOTES BOARD MUST SURVIVE A NOTE ON A CONTACT.
 *
 * The board's query joins deals and automations on a note's entity id, which is
 * text: a deal id for a deal note, an EMAIL ADDRESS for a contact note. It
 * guarded the cast with `entity_id ~ '^[0-9]+$' AND d.id = entity_id::int` —
 * but SQL does not promise to evaluate an AND left to right. When the planner
 * ran the cast first, one contact note ("ana@example.com"::int) made the whole
 * board answer 500 for everyone.
 *
 * It surfaced the moment Janus wrote its first note through the same helper
 * the header's quick-note button uses, in a browser check — no test read the
 * board at all. A CASE expression does guarantee order, and this pins it.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let notes: typeof import("./notes");

before(async () => {
  ({ pg } = await installTestDb());
  notes = await import("./notes");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  await pg.query(
    `INSERT INTO users (id, email, email_normalized, password_hash, name, role, active) VALUES (1, 'a@x.com', 'a@x.com', 'x', 'Ada', 'admin', true)`,
  );
  await pg.query(`INSERT INTO customer_metrics (customer_key, email, first_name) VALUES ('ana@example.com', 'ana@example.com', 'Ana')`);
  await pg.query(`INSERT INTO deals (id, title, stage, owner_id, created_by) VALUES (7, 'Clinic restock', 'proposal', 1, 1)`);
  await pg.query(
    `INSERT INTO notes (customer_key, entity_type, entity_id, author_id, body) VALUES
       ('ana@example.com', 'contact', 'ana@example.com', 1, 'on a contact'),
       (null, 'deal', '7', 1, 'on a deal'),
       (null, 'company', 'Acme / Ltd', 1, 'on a company'),
       (null, null, null, 1, 'standalone')`,
  );
});

test("the board lists notes on contacts, deals, companies and nothing at all", async () => {
  const rows = await notes.listAllNotes({ userId: 1, isAdmin: true, role: "admin" }, {});
  assert.deepEqual(rows.map((n) => n.body).sort(), ["on a company", "on a contact", "on a deal", "standalone"]);
  const deal = rows.find((n) => n.body === "on a deal");
  assert.equal(deal?.entity?.label, "Clinic restock", "the deal note lost its deal");
  const contact = rows.find((n) => n.body === "on a contact");
  assert.equal(contact?.entity?.href, "/contacts/ana%40example.com");
});

test("an entity id too long to be a number does not break the board either", async () => {
  // entity_id is free text from POST /api/notes. Eleven digits pass a bare
  // "all digits" check and then overflow the cast to integer.
  await pg.query(`INSERT INTO notes (customer_key, entity_type, entity_id, author_id, body) VALUES (null, 'deal', '99999999999', 1, 'on a deal that cannot exist')`);
  const rows = await notes.listAllNotes({ userId: 1, isAdmin: true, role: "admin" }, {});
  assert.equal(rows.length, 5);
});
