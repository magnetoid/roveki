/** Audit trail viewer (§19): paginated entries with the acting user's name. */
import { getClient } from "@/db";

export interface AuditEntry {
  id: number;
  userId: number | null;
  userName: string | null;
  userEmail: string | null;
  action: string;
  entity: string | null;
  entityId: string | null;
  detail: unknown;
  ip: string | null;
  createdAt: string | null;
}

export async function listAudit(
  page: { limit: number; offset: number },
  action?: string,
): Promise<{ rows: AuditEntry[]; total: number }> {
  const client = getClient();
  const where = action ? `WHERE a.action = $3` : "";
  const params: unknown[] = [page.limit, page.offset];
  if (action) params.push(action);

  const { rows } = await client.query<AuditEntry>(
    `SELECT a.id, a.user_id AS "userId", u.name AS "userName", u.email AS "userEmail",
            a.action, a.entity, a.entity_id AS "entityId", a.detail, a.ip,
            a.created_at AS "createdAt"
     FROM audit_log a
     LEFT JOIN users u ON u.id = a.user_id
     ${where}
     ORDER BY a.id DESC
     LIMIT $1 OFFSET $2`,
    params,
  );

  const { rows: countRows } = await client.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM audit_log a ${action ? "WHERE a.action = $1" : ""}`,
    action ? [action] : [],
  );

  return { rows, total: countRows[0]?.n ?? 0 };
}

export async function auditActions(): Promise<string[]> {
  const { rows } = await getClient().query<{ action: string }>(
    `SELECT DISTINCT action FROM audit_log ORDER BY action`,
  );
  return rows.map((r) => r.action);
}
