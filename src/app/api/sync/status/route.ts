import { NextResponse } from "next/server";
import { getClient } from "@/db";
import { requireUser, AuthError } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * Is a sync running, and how far has it got?
 *
 * Polled by the dashboard banner, so the IDLE case is what matters — and idle is
 * the case ~100% of the time. This used to do the same seven queries on every
 * poll regardless: four unbounded `COUNT(*)` over the largest tables in the
 * schema, a self-heal UPDATE, the run lookup and an order-span aggregate. At a
 * 3-second interval that was ~140 queries a minute per open tab, all to render
 * nothing, and it got slower as the store grew.
 *
 * The counts and the span are only ever displayed INSIDE the running banner, so
 * they are now only computed when a sync is actually running. Idle costs one
 * indexed query.
 */
export async function GET() {
  try {
    await requireUser();
    const c = getClient();

    // The one query the idle path needs.
    const latest = await c.query<{
      id: number;
      type: string;
      status: string;
      trigger: string | null;
      started_at: string;
      finished_at: string | null;
      seconds: number;
      stale: boolean;
    }>(
      `SELECT id, type, status, trigger, started_at, finished_at,
              EXTRACT(EPOCH FROM (coalesce(finished_at, now()) - started_at))::int AS seconds,
              (status = 'running' AND started_at < now() - interval '2 hours') AS stale
         FROM sync_runs ORDER BY started_at DESC LIMIT 1`,
    );
    let run = latest.rows[0] ?? null;

    // Self-heal: a 'running' row this old has no live process behind it —
    // serverless full syncs die at the function time limit without closing their
    // row, which left the banner spinning forever. Now conditional on having
    // actually seen such a row, rather than a blind UPDATE on every poll.
    if (run?.stale) {
      await c.query(
        `UPDATE sync_runs SET status = 'error', finished_at = now(),
           error = 'Presumed dead: no completion after 2h. Serverless full syncs exceed the time limit - run pnpm backfill from a machine.'
         WHERE id = $1 AND status = 'running'`,
        [run.id],
      );
      run = { ...run, status: "error" };
    }

    if (run?.status !== "running") {
      // Nothing to show. The banner renders only while running, so the counts
      // and span would be discarded.
      return NextResponse.json({ counts: null, run, orderSpan: null });
    }

    const count = async (t: string) =>
      (await c.query<{ n: number }>(`SELECT count(*)::int n FROM ${t}`)).rows[0]?.n ?? 0;
    const [orders, items, customers, products, orderSpan] = await Promise.all([
      count("woo_orders"),
      count("woo_order_items"),
      count("woo_customers"),
      count("woo_products"),
      c.query<{ oldest: string | null; newest: string | null }>(
        `SELECT min(date_created)::date AS oldest, max(date_created)::date AS newest FROM woo_orders`,
      ),
    ]);

    return NextResponse.json({
      counts: { orders, items, customers, products },
      run,
      orderSpan: orderSpan.rows[0] ?? null,
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
}
