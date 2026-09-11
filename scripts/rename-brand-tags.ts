/**
 * One-off: rename the product tags that carried the previous brand name.
 *
 * The tag STRINGS are the join key between a contact and the next-best-action
 * rules in lib/crm/opportunities.ts ("Roveki prospect" → the sample suggestion,
 * "Roveki user" → the filler-switch rule). Renaming the constants in code
 * without renaming the stored rows would leave already-tagged contacts matching
 * nothing, so those two suggestions would silently stop firing for them.
 *
 * Idempotent: a contact that already carries the new tag keeps the row it has
 * (the (customer_key, tag) primary key would reject a second) and its stale row
 * is deleted instead. Safe to re-run.
 *
 * RETURNING rather than rowCount — SqlClient only promises `{ rows }`, so a
 * rowCount read would report a permanent zero (see lib/crm/auto-tasks.ts).
 *
 *   pnpm tags:rename-brand
 */
import { getDb, getClient, closeDb } from "@/db";

const RENAMES: ReadonlyArray<readonly [from: string, to: string]> = [
  ["Prodermis prospect", "Roveki prospect"],
  ["Prodermis user", "Roveki user"],
];

async function main() {
  await getDb(); // awaits driver readiness before the raw client is used
  const c = getClient();
  for (const [from, to] of RENAMES) {
    // Move the tag only where the contact does not already hold the new one…
    const moved = await c.query<{ customer_key: string }>(
      `update customer_tags as t set tag = $2
        where t.tag = $1
          and not exists (
            select 1 from customer_tags as x
             where x.customer_key = t.customer_key and x.tag = $2
          )
      returning t.customer_key`,
      [from, to],
    );
    // …and drop whatever still carries the old tag, i.e. exactly the duplicates.
    const dropped = await c.query<{ customer_key: string }>(
      `delete from customer_tags where tag = $1 returning customer_key`,
      [from],
    );
    console.log(
      `"${from}" → "${to}": ${moved.rows.length} renamed, ${dropped.rows.length} duplicate(s) removed`,
    );
  }
}

main()
  .then(closeDb)
  .catch(async (err) => {
    console.error("[rename-brand-tags] failed:", err);
    await closeDb();
    process.exit(1);
  });
