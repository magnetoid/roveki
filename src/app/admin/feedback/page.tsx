import { desc, eq, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { feedback, users } from "@/db/schema";
import { requirePageUser } from "@/lib/session";
import { PageHeader } from "@/components/page-header";
import { FeedbackPanel, type FeedbackItem } from "@/components/admin/feedback-panel";

export const dynamic = "force-dynamic";

/** Super Admin → Feedback: every in-app report (bug/issue/recommendation) with
 * the reporter, page, console logs and screenshot — worked through via status. */
export default async function AdminFeedbackPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") redirect("/");

  const db = await getDb();
  const rows = await db
    .select({
      id: feedback.id,
      type: feedback.type,
      priority: feedback.priority,
      body: feedback.body,
      page: feedback.page,
      userAgent: feedback.userAgent,
      logs: feedback.logs,
      screenshot: feedback.screenshot,
      context: feedback.context,
      status: feedback.status,
      adminNote: feedback.adminNote,
      createdAt: feedback.createdAt,
      reporter: users.name,
      reporterEmail: users.email,
    })
    .from(feedback)
    .leftJoin(users, eq(users.id, feedback.userId))
    // Open items first, then by priority (urgent → low), then newest — so the
    // most pressing reports surface at the top of the queue.
    .orderBy(
      sql`case ${feedback.status} when 'open' then 0 when 'in_progress' then 1 else 2 end`,
      sql`case ${feedback.priority} when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end`,
      desc(feedback.createdAt),
    )
    .limit(200);

  return (
    <div>
      <PageHeader
        title="Feedback"
        description="Reports sent from the avatar menu — bugs, issues and recommendations, with the page, recent console logs and a screenshot attached."
      />
      <FeedbackPanel initialItems={rows as FeedbackItem[]} />
    </div>
  );
}
