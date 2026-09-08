import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Backup dump pagination. A table with a single (text or numeric) primary key is
 * dumped by keyset (WHERE key > cursor), which is skip-safe: deleting or inserting
 * a row BELOW the cursor between pages can't drop or duplicate a later row — the
 * bug that stable-ordered OFFSET paging has. `customer_contact` has a TEXT
 * primary key (customer_key), so before this change it took the OFFSET path and
 * was vulnerable; this pins the keyset behaviour.
 */
let core: typeof import("@/lib/backup/core");
let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];

before(async () => {
  ({ pg } = await installTestDb());
  core = await import("@/lib/backup/core");
});
beforeEach(resetTestDb);
after(teardownTestDb);

function contactInfo() {
  const info = core.tableRegistry().find((t) => t.name === "customer_contact");
  assert.ok(info, "customer_contact is a registered backup table");
  return info!;
}

async function seedContacts(keys: string[]) {
  for (const k of keys) {
    await pg.query(
      `INSERT INTO customer_contact (org_id, project_id, customer_key) VALUES ('default', 'default', $1)`,
      [k],
    );
  }
}

test("keyset dump returns every row across page boundaries", async () => {
  const keys = ["a", "b", "c", "d", "e"];
  await seedContacts(keys);
  const info = contactInfo();
  // pageSize 2 → 3 pages (a,b | c,d | e).
  const rows = await core.dumpTable(info, undefined, info.columns, { pageSize: 2 });
  assert.deepEqual(
    rows.map((r) => r.customerKey).sort(),
    keys,
    "all rows dumped, none skipped or duplicated across pages",
  );
});

test("a row deleted BELOW the cursor between pages is not skipped (OFFSET would drop it)", async () => {
  await seedContacts(["a", "b", "c", "d"]);
  const info = contactInfo();

  // After the first page (a,b) is read, delete 'a'. With OFFSET the second page
  // would be `OFFSET 2` over the now-3-row table → [d], SILENTLY SKIPPING c.
  // With keyset (WHERE key > 'b') the second page is [c,d] — c survives.
  let deleted = false;
  const rows = await core.dumpTable(info, undefined, info.columns, {
    pageSize: 2,
    afterPage: async () => {
      if (!deleted) {
        deleted = true;
        await pg.query(`DELETE FROM customer_contact WHERE customer_key = 'a'`);
      }
    },
  });

  const keys = rows.map((r) => r.customerKey);
  assert.ok(keys.includes("c"), `'c' must not be skipped — got [${keys.join(", ")}]`);
  assert.ok(keys.includes("d"), "'d' present");
});
