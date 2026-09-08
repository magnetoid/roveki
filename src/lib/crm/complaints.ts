/** Typed complaints (§15, §4): logged customer issues, distinct from the
 * order-derived "issues" in the complaints panel. Pure 6-month counter +
 * list/add/recent-count DB helpers. */
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { complaints, users } from "@/db/schema";

export interface ComplaintView {
  id: number;
  customerKey: string;
  orderId: number | null;
  category: string;
  severity: string;
  body: string;
  status: string;
  createdBy: number;
  createdAt: Date | null;
  createdByName: string | null;
}

/** Count complaints whose createdAt falls within `windowDays` (default 180) of
 * `now`. Pure; the boundary (exactly windowDays ago) is inclusive. */
export function countRecentComplaints(
  rows: Pick<ComplaintView, "createdAt">[],
  now: Date = new Date(),
  windowDays = 180,
): number {
  const since = now.getTime() - windowDays * 86_400_000;
  let n = 0;
  for (const r of rows) {
    if (!r.createdAt) continue;
    const t = new Date(r.createdAt).getTime();
    if (!Number.isNaN(t) && t >= since) n += 1;
  }
  return n;
}

/** All logged complaints for a customer, newest first, with the author's name. */
export async function listComplaints(customerKey: string): Promise<ComplaintView[]> {
  const db = await getDb();
  return db
    .select({
      id: complaints.id,
      customerKey: complaints.customerKey,
      orderId: complaints.orderId,
      category: complaints.category,
      severity: complaints.severity,
      body: complaints.body,
      status: complaints.status,
      createdBy: complaints.createdBy,
      createdAt: complaints.createdAt,
      createdByName: users.name,
    })
    .from(complaints)
    .leftJoin(users, eq(users.id, complaints.createdBy))
    .where(eq(complaints.customerKey, customerKey))
    .orderBy(desc(complaints.createdAt));
}

/** Insert a complaint and return the new id. Caller validates enums + auth. */
export async function addComplaint(input: {
  customerKey: string;
  orderId: number | null;
  category: string;
  severity: string;
  body: string;
  createdBy: number;
}): Promise<{ id: number }> {
  const db = await getDb();
  const [created] = await db
    .insert(complaints)
    .values({
      customerKey: input.customerKey,
      orderId: input.orderId,
      category: input.category,
      severity: input.severity,
      body: input.body,
      createdBy: input.createdBy,
    })
    .returning({ id: complaints.id });
  return { id: created.id };
}

/** Number of complaints logged for a customer in the last `windowDays` (6mo). */
export async function recentComplaintCount(customerKey: string, windowDays = 180): Promise<number> {
  const rows = await listComplaints(customerKey);
  return countRecentComplaints(rows, new Date(), windowDays);
}
