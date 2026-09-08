-- Indexes for the reads that run on every page load.
--
-- Hand-written, like 0095: there is a journal entry and NO meta/0098_snapshot.json,
-- so these are invisible to drizzle-kit and are deliberately not declared in
-- src/db/schema/**.ts. That is the established precedent here, and it is safe in
-- one direction only — drizzle-kit diffs the schema against the last snapshot, and
-- an index in neither is never proposed for removal. Do not half-adopt it by
-- declaring some of these in the schema files.
--
-- Three constraints shaped this file, all verified rather than assumed:
--
--   * CREATE INDEX CONCURRENTLY is impossible. drizzle wraps every PGlite
--     migration in a single transaction (pg-core/dialect.js), and CONCURRENTLY
--     cannot run inside one — it would break the whole test suite, not one test.
--     So each statement takes a build lock on its table. Apply when the store is
--     quiet; the Woo sync, webhook ingest and inbox writes queue behind it.
--   * neon-http's migrator has no transaction at all, so a failure partway leaves
--     some indexes created and no journal row, and the next deploy re-runs the
--     whole file. Every statement is IF NOT EXISTS so the re-run is a no-op.
--     Do not add a non-idempotent statement here.
--   * drizzle splits this file ONLY on the breakpoint markers, never on `;`, so
--     the DO blocks at the end are one statement each despite their semicolons.

-- customer_contact had NO index but its primary key. Serves the correlated EXISTS
-- on the Companies page (one full scan per company group today), the duplicate
-- check on the contact record, the merge UPDATE and the /orders company filter.
CREATE INDEX IF NOT EXISTS "customer_contact_company_idx"
  ON "customer_contact" USING btree ("company");
--> statement-breakpoint

-- Company lookup is case- and space-insensitive everywhere it happens, so the
-- plain index above cannot serve it. The expression must be written EXACTLY as
-- the queries write it: Postgres matches an expression index by the shape of the
-- parsed expression, not by the text. Both lower() and btrim() are immutable, so
-- indexing them is legal. The company money panel embeds this predicate six times
-- per render.
CREATE INDEX IF NOT EXISTS "customer_contact_company_lower_idx"
  ON "customer_contact" USING btree (lower(trim("company")));
--> statement-breakpoint

-- Phone matching compares digits only, because a store holds the same number as
-- "07700 900123", "+447700900123" and "(01234) 567890". Lead Finder asks for that
-- expression by equality, which a btree answers; the inbound webhook asks by
-- trailing-digit suffix, which needs the trigram index at the end of this file.
CREATE INDEX IF NOT EXISTS "customer_contact_phone_digits_idx"
  ON "customer_contact" USING btree (regexp_replace(coalesce("phone",''), '\D', '', 'g'));
--> statement-breakpoint

-- "Recently acquired" on My Day filters AND sorts on this column, and it had no
-- index. One key, so the range predicate and the sort are answered by the same
-- bounded scan. NULLS LAST is declared because first_order_at really is nullable
-- (a manually-added contact has never ordered) — unlike total_spent, where the
-- same clause was a no-op that defeated the index and has been removed.
CREATE INDEX IF NOT EXISTS "customer_metrics_first_order_at_desc_idx"
  ON "customer_metrics" USING btree ("first_order_at" DESC NULLS LAST);
--> statement-breakpoint

-- "Latest message per customer" is the shape /inbox is built on, and it is also
-- evaluated once per row of the contacts list for the "last contacted" column.
-- customer_key ASC + created_at DESC is character-for-character the DISTINCT ON
-- ordering, so it stops being a sort of the whole table. Deliberately not partial
-- on direction: the contacts-list queries DO filter direction = 'out', but the
-- two /inbox queries — the DISTINCT ON and the conversation thread — do not, so a
-- partial index would serve the smaller caller and leave the larger one scanning.
-- Splitting it into two indexes on the highest-insert table is not worth that.
CREATE INDEX IF NOT EXISTS "messages_customer_created_idx"
  ON "messages" USING btree ("customer_key", "created_at" DESC);
--> statement-breakpoint

-- Probably the biggest win here. tracking_events takes one row per pageview, and
-- My Day runs a LATERAL against it for every customer row plus two correlated NOT
-- EXISTS on the same table. With only the single-column index each of those
-- fetches every event that customer ever generated and sorts them; with this one
-- it stops at the first row.
CREATE INDEX IF NOT EXISTS "tracking_events_customer_created_idx"
  ON "tracking_events" USING btree ("customer_key", "created_at" DESC);
--> statement-breakpoint

-- Every Customer 360 render issues about seven queries filtered on this column,
-- and several sort by date. The per-product "last quantity ordered" subquery
-- re-fetches and re-sorts that customer's whole order history once per product
-- row. date_created is nullable, so NULLS LAST is declared (same reasoning as
-- 0095) — and note that the declared ordering has to match the query EXACTLY:
-- the main order-history list said plain DESC and so could not have used this
-- index at all. It now says NULLS LAST, which is also the better ordering, since
-- a dateless skeleton row was heading the customer's history.
CREATE INDEX IF NOT EXISTS "woo_orders_email_created_desc_idx"
  ON "woo_orders" USING btree ("email_normalized", "date_created" DESC NULLS LAST);
--> statement-breakpoint

-- /inbox sorts every conversation by this column before its three per-row
-- subqueries are evaluated. With the index the LIMIT becomes a top-N scan.
CREATE INDEX IF NOT EXISTS "chat_sessions_last_message_desc_idx"
  ON "chat_sessions" USING btree ("last_message_at" DESC NULLS LAST);
--> statement-breakpoint

-- Recent notes on My Day, and the notes group in global search. Not partial on
-- is_private: search appends "OR author_id = N" for non-admins and nothing at all
-- for admins, so neither form implies a partial predicate.
CREATE INDEX IF NOT EXISTS "notes_created_desc_idx"
  ON "notes" USING btree ("created_at" DESC);
--> statement-breakpoint

-- Two equality keys then a sorted third — the textbook composite. A default btree
-- is ASC NULLS LAST, which is exactly how "my open tasks" orders by due date, so
-- the sort comes free. The same index serves the four task counts on My Day,
-- which today use one single-column index and then filter and sort.
CREATE INDEX IF NOT EXISTS "tasks_assignee_status_due_idx"
  ON "tasks" USING btree ("assigned_user_id", "status", "due_at");
--> statement-breakpoint

-- The alias table's primary key is old_key, so resolving a merged customer's
-- former keys — which a Customer 360 render does about nine times — had no index
-- and scanned. Honest note: this table holds one row per manual merge, so it is a
-- single heap page and this will not move any timing. It is here for hygiene.
CREATE INDEX IF NOT EXISTS "customer_aliases_new_key_idx"
  ON "customer_aliases" USING btree ("new_key");
--> statement-breakpoint

-- Same honesty: push_log takes one row per broadcast, so it is hundreds of rows
-- and already sub-millisecond. It serves the per-customer push history panel
-- (target = 'customer:<key>' ORDER BY created_at DESC) and ONLY that — the global
-- recent-sends list has no target predicate, so an index led by target cannot
-- supply its ordering. Included for completeness; do not count it as a win.
CREATE INDEX IF NOT EXISTS "push_log_target_created_idx"
  ON "push_log" USING btree ("target", "created_at" DESC);
--> statement-breakpoint

-- Four of the indexes above have a leading column that exactly matches an older
-- single-column index (messages_customer_idx, tracking_events_customer_idx,
-- woo_orders_email_normalized_index, and chat_sessions' pair), which makes those
-- older ones pure write overhead on high-insert tables. The DROPs are deliberately
-- NOT here: ship the additions, confirm on Neon that the plans are what the
-- EXPLAINs predicted, then remove them in a follow-up. Dropping an index you still
-- need is a much worse afternoon than carrying one you don't.

-- pg_trgm, guarded twice.
--
-- The extension is trusted, so Neon installs it without superuser. PGlite has
-- exactly one available extension (plpgsql) and raises 0A000 here, which would
-- abort the single migration transaction and take down the entire test suite.
--
-- A PL/pgSQL EXCEPTION clause opens an implicit subtransaction, so catching the
-- error rolls back to that savepoint and the enclosing transaction survives —
-- that is what makes this safe, not the IF NOT EXISTS (which suppresses "already
-- exists", not "is not available"). WHEN OTHERS is deliberate: a missing library
-- raises 58P01 and a locked-down role raises 42501, and any uncaught one breaks
-- the suite. The cost of that breadth is stated in the trade-off below.
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
EXCEPTION WHEN OTHERS THEN
  -- Trade-off accepted knowingly: this also swallows a real failure on Neon, and
  -- then the only signal is a NOTICE in the deploy log that nobody reads. That is
  -- why Super Admin -> Server grew a "Fast text search" fact reading pg_extension
  -- directly (observability/server-info.ts, dbStats.trigramSearch) — it shipped
  -- WITH this migration, precisely because this block cannot report its own
  -- failure. Check there, not here; this block's silence proves nothing.
  RAISE NOTICE 'pg_trgm unavailable (%: %) - trigram indexes skipped', SQLSTATE, SQLERRM;
END
$$;
--> statement-breakpoint

-- The dependent indexes fail too when the extension is absent — a top-level
-- "USING gin (col gin_trgm_ops)" raises 42704 at PARSE time, which no EXCEPTION
-- block can catch because the statement never begins executing. EXECUTE is what
-- closes that hole: dynamic SQL is parsed only if the branch is taken, so on
-- PGlite the missing operator class is never looked up.
--
-- Scoped to customer_contact on purpose. The equivalent pair on customer_metrics
-- would accelerate the contacts search, but recompute DELETEs and re-INSERTs that
-- whole table, so two GIN indexes there are rebuilt by insert on every run. That
-- is a recurring cost no page-load win pays for automatically, and it needs to be
-- measured against a real recompute before it ships. customer_contact is upserted
-- in place, so it carries no such cost.
DO $do$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
    -- Global search's company group: single-table, so the planner can use this.
    EXECUTE $ddl$CREATE INDEX IF NOT EXISTS "customer_contact_company_trgm_idx"
      ON "customer_contact" USING gin (lower("company") gin_trgm_ops)$ddl$;
    -- Matching an inbound SMS or call to a contact by the last digits of the
    -- number. That predicate is a LEADING-wildcard LIKE, which no btree can serve
    -- however the expression is indexed, and it runs on every inbound webhook —
    -- re-evaluating a regex over every contact row.
    EXECUTE $ddl$CREATE INDEX IF NOT EXISTS "customer_contact_phone_digits_trgm_idx"
      ON "customer_contact" USING gin (
        regexp_replace(coalesce("phone",''), '\D', '', 'g') gin_trgm_ops)$ddl$;
  END IF;
END
$do$;
