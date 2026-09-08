-- Match the /orders list sort exactly, so it stops full-sorting woo_orders.
--
-- The page orders by `date_created DESC NULLS LAST, id DESC`. The existing
-- woo_orders_date_created_index is a default btree — ASC NULLS LAST — which read
-- backwards yields DESC NULLS FIRST, so the planner could not use it and sorted
-- the whole matching set on every view.
--
-- NULLS LAST is declared here rather than dropped from the query: date_created
-- is nullable and the order-details upsert can leave a skeleton row with no
-- date, so DESC alone (= NULLS FIRST in Postgres) would surface those rows at
-- the top of page one. The `id DESC` tiebreak makes pagination stable.
CREATE INDEX IF NOT EXISTS "woo_orders_created_desc_idx"
  ON "woo_orders" USING btree ("date_created" DESC NULLS LAST, "id" DESC);
