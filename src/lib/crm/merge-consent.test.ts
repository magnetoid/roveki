import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { DO_NOT_CONTACT_TAG, EMAIL_UNSUBSCRIBED_TAG } from "@/lib/messaging/consent";

/**
 * AN OPT-OUT MUST SURVIVE A MERGE **AND** AN UNMERGE.
 *
 * Merge moved every tag onto the winner and deleted whatever was left, so the
 * loser key kept nothing. Unmerge deletes the alias and nothing else — but the
 * recompute it triggers resurrects the old key: with the alias gone the orders
 * stop folding, customer_metrics gets its row back, and materializeAll re-admits
 * it to every matching segment. It came back with ZERO tags.
 *
 * canContact reads an absent tag as permission — "no opt-out on file" and "we
 * lost the opt-out" are the same state to it — so someone who had clicked
 * unsubscribe under address A, was merged into B, then unmerged, became a live
 * marketing recipient again. PECR-adjacent, and silent: elsewhere the app treats
 * these two tags as protected (removing one needs manager+ and is audited),
 * while unmerge lifted them with no audit and no warning.
 *
 * The fix is to COPY rather than MOVE those two tags. The row left on the dead
 * key is inert while merged (every read path resolves through customer_aliases)
 * and is exactly what makes unmerge restore the opt-out with no new state.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let merge: typeof import("./merge");
let consent: typeof import("@/lib/messaging/consent");
let tags: typeof import("./tags");

before(async () => {
  ({ pg } = await installTestDb());
  merge = await import("./merge");
  consent = await import("@/lib/messaging/consent");
  tags = await import("./tags");
});
after(teardownTestDb);
beforeEach(resetTestDb);

const LOSER = "ada@old.example.com";
const WINNER = "ada@new.example.com";

async function seedPair() {
  for (const key of [LOSER, WINNER]) {
    await pg.query(
      `INSERT INTO customer_metrics (customer_key, source, email, paid_orders_count)
       VALUES ($1, 'manual', $1, 1)`,
      [key],
    );
  }
  // The loser unsubscribed. The winner never expressed anything.
  await pg.query(`INSERT INTO customer_tags (customer_key, tag) VALUES ($1, $2)`, [
    LOSER,
    EMAIL_UNSUBSCRIBED_TAG,
  ]);
  // An ordinary tag, to prove the copy rule is narrow: this one still MOVES.
  await pg.query(`INSERT INTO customer_tags (customer_key, tag) VALUES ($1, 'VIP')`, [LOSER]);
}

test("the winner inherits the opt-out — a merge never makes someone contactable", async () => {
  await seedPair();
  assert.equal((await consent.canContact(WINNER, "email")).ok, true, "precondition: the winner starts contactable");

  await merge.mergeContacts(LOSER, WINNER, 1);

  const decision = await consent.canContact(WINNER, "email");
  assert.equal(decision.ok, false, "the surviving contact must carry the opt-out");
  assert.equal(decision.reason, "unsubscribed");
});

test("UNMERGE: the resurrected contact is still opted out", async () => {
  // The defect. Before the fix this returned ok:true — the whole point.
  await seedPair();
  await merge.mergeContacts(LOSER, WINNER, 1);
  await merge.unmergeContact(LOSER, 1);

  const decision = await consent.canContact(LOSER, "email");
  assert.equal(decision.ok, false, "an unsubscribe must not be undone by an unmerge");
  assert.equal(decision.reason, "unsubscribed");
  // …and the winner keeps it too. Both identities were opted out; splitting them
  // must not opt either back in.
  assert.equal((await consent.canContact(WINNER, "email")).ok, false, "the winner keeps its copy");
});

test("the global kill-switch behaves the same way", async () => {
  await pg.query(
    `INSERT INTO customer_metrics (customer_key, source, email) VALUES ($1,'manual',$1), ($2,'manual',$2)`,
    [LOSER, WINNER],
  );
  await pg.query(`INSERT INTO customer_tags (customer_key, tag) VALUES ($1, $2)`, [LOSER, DO_NOT_CONTACT_TAG]);

  await merge.mergeContacts(LOSER, WINNER, 1);
  await merge.unmergeContact(LOSER, 1);

  for (const channel of ["email", "sms"] as const) {
    const d = await consent.canContact(LOSER, channel);
    assert.equal(d.ok, false, `"Do not contact" must survive on ${channel}`);
    assert.equal(d.reason, "do_not_contact");
  }
});

test("ORDINARY tags still move — the rule is narrow, not a blanket copy", async () => {
  // If everything were copied, an unmerge would resurrect a contact carrying a
  // full set of stale tags it had no claim to, and segment membership built on
  // those tags would double-count across both identities while merged.
  await seedPair();
  await merge.mergeContacts(LOSER, WINNER, 1);

  assert.ok((await tags.listTags(WINNER)).includes("VIP"), "the winner gets the ordinary tag");
  const left = await pg.query<{ tag: string }>(`SELECT tag FROM customer_tags WHERE customer_key = $1`, [LOSER]);
  assert.deepEqual(
    left.rows.map((r) => r.tag).sort(),
    [EMAIL_UNSUBSCRIBED_TAG],
    "only the consent tag stays behind on the dead key",
  );
});

test("the retained tag is invisible in the tag filter", async () => {
  // The cost of leaving a row on a dead key: the filter counts rows, so without
  // this the "Unsubscribed: email" count would promise one more contact than it
  // can show — for every merged unsubscriber, forever.
  await seedPair();
  await merge.mergeContacts(LOSER, WINNER, 1);

  const counts = new Map((await tags.allTags()).map((t) => [t.tag, t.count]));
  assert.equal(counts.get(EMAIL_UNSUBSCRIBED_TAG), 1, "one visible contact carries it, not two");
  assert.equal(counts.get("VIP"), 1);
});

/**
 * THE OMNISEND-ONLY OPT-OUT — the one this file did not cover.
 *
 * Every case above seeds the opt-out as a TAG. But an unsubscribe clicked inside
 * an Omnisend campaign never creates a tag: it lives only in the
 * `omnisend_contacts` mirror. Merge carried that state onto the winner's mirror
 * row, which reads as sufficient and is not — the mirror is refreshed from
 * Omnisend BY customer_key, and the winner's address is still subscribed there,
 * because the opt-out was recorded against the address that just stopped
 * existing here.
 *
 * So `canContact` (which refreshes when the mirror is older than 6h) or the
 * nightly bulk enrich would overwrite the carried 'unsubscribed' with
 * 'subscribed', and the next campaign would deliver to someone who had opted
 * out. The merge now also writes the app-native tag, which no Omnisend pull
 * touches and which canContact checks first.
 */
test("an Omnisend-only unsubscribe survives the mirror being refreshed after the merge", async () => {
  for (const key of [LOSER, WINNER]) {
    await pg.query(
      `INSERT INTO customer_metrics (customer_key, source, email, paid_orders_count)
       VALUES ($1, 'manual', $1, 1)`,
      [key],
    );
  }
  // The opt-out exists ONLY in the Omnisend mirror — no tag anywhere.
  await pg.query(
    `INSERT INTO omnisend_contacts (customer_key, status, email_status, synced_at)
     VALUES ($1, 'unsubscribed', 'unsubscribed', now())`,
    [LOSER],
  );
  assert.deepEqual(await tags.listTags(LOSER), [], "precondition: the opt-out is not a tag");

  await merge.mergeContacts(LOSER, WINNER, 1);

  assert.ok(
    (await tags.listTags(WINNER)).includes(EMAIL_UNSUBSCRIBED_TAG),
    "the merge must write the durable tag, not rely on the mirror it just wrote",
  );

  // Now do what the real system does within 6 hours: re-read Omnisend for the
  // WINNER's address, which is still subscribed there.
  await pg.query(
    `UPDATE omnisend_contacts SET status = 'subscribed', email_status = 'subscribed', synced_at = now()
      WHERE customer_key = $1`,
    [WINNER],
  );

  const decision = await consent.canContact(WINNER, "email");
  assert.equal(decision.ok, false, "still opted out after the mirror says subscribed");
  assert.equal(decision.reason, "unsubscribed");
});

test("a merge of two subscribed contacts does NOT invent an opt-out", async () => {
  // The opposite error: writing the tag unconditionally would silence someone
  // who never asked to be.
  for (const key of [LOSER, WINNER]) {
    await pg.query(
      `INSERT INTO customer_metrics (customer_key, source, email, paid_orders_count)
       VALUES ($1, 'manual', $1, 1)`,
      [key],
    );
    await pg.query(
      `INSERT INTO omnisend_contacts (customer_key, status, email_status, synced_at)
       VALUES ($1, 'subscribed', 'subscribed', now())`,
      [key],
    );
  }
  await merge.mergeContacts(LOSER, WINNER, 1);
  assert.deepEqual(await tags.listTags(WINNER), [], "no opt-out was expressed, so none may be recorded");
  assert.equal((await consent.canContact(WINNER, "email")).ok, true);
});
