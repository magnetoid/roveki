/**
 * How long Janus's own records are kept.
 *
 * The activity log records every look Janus takes at every customer, and it
 * grows with each run. Kept for ever it would become the largest store of
 * "who was looked at, when, and why" in the app — data nobody needs after the
 * decisions it explains are long past. Bell notifications are kept 180 days
 * for the same reason; so are these.
 *
 * A PENDING proposal is never removed by age: it expires (14 days) and is then
 * a decided row like any other. The audit log is separate and is not touched.
 */
import { getClient } from "@/db";

export const JANUS_RETENTION_DAYS = 180;

export async function purgeOldJanusRecords(): Promise<{ activity: number; proposals: number; runs: number }> {
  const c = getClient();
  const cutoff = `now() - interval '${JANUS_RETENTION_DAYS} days'`;
  const activity = await c.query(`delete from agent_activity where at < ${cutoff} returning 1`, []);
  const proposals = await c.query(
    `delete from agent_proposals where status not in ('pending', 'running') and coalesce(decided_at, created_at) < ${cutoff} returning 1`,
    [],
  );
  const runs = await c.query(`delete from agent_runs where started_at < ${cutoff} returning 1`, []);
  return { activity: activity.rows.length, proposals: proposals.rows.length, runs: runs.rows.length };
}
