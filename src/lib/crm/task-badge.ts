/** Tiny app-shell badge: open tasks for the signed-in user that are overdue or
 * due today (scoped to assigned_user_id). Reuses the dashboard task-count shape;
 * does NOT touch the Resend owner digest in notifications.ts. */
import { getClient } from "@/db";
import { LOCAL_TOMORROW_START } from "./time-sql";

export interface TaskBadgeCounts {
  overdue: number;
  today: number;
}

export async function getTaskBadgeCounts(userId: number): Promise<TaskBadgeCounts> {
  const client = getClient();
  const { rows } = await client.query<{ overdue: string; today: string }>(
    `SELECT
       (SELECT count(*) FROM tasks
          WHERE assigned_user_id = $1 AND status = 'open' AND due_at < now()) AS overdue,
       (SELECT count(*) FROM tasks
          WHERE assigned_user_id = $1 AND status = 'open'
            AND due_at >= now()
            AND due_at < ${LOCAL_TOMORROW_START}) AS today`,
    [userId],
  );
  return { overdue: Number(rows[0]?.overdue ?? 0), today: Number(rows[0]?.today ?? 0) };
}
