/** AI "Plan my day" — turns the logged-in user's CRM data (tasks, due-to-reorder,
 * at-risk VIPs, unassigned accounts, recent team notes) into a short, prioritized
 * briefing. Falls back to a deterministic plan when AI isn't configured. */
import { getDashboard, type DashboardData } from "@/lib/crm/dashboard";
import { aiComplete } from "@/lib/crm/ai-summary";
import { isAiConfigured } from "@/lib/settings";

function fallbackPlan(d: DashboardData): string {
  const names = (arr: { name: string }[], n: number) => arr.slice(0, n).map((c) => c.name).join(", ");
  const lines: string[] = [];
  if (d.counts.overdueTasks > 0) lines.push(`- Clear ${d.counts.overdueTasks} overdue task${d.counts.overdueTasks === 1 ? "" : "s"} first.`);
  if (d.dueReorder.length) lines.push(`- Chase top due-to-reorder accounts: ${names(d.dueReorder, 3)}.`);
  if (d.atRiskVips.length) lines.push(`- Win back at-risk VIPs: ${names(d.atRiskVips, 3)}.`);
  if (d.unassigned.length) lines.push(`- Claim unassigned high-value accounts: ${names(d.unassigned, 2)}.`);
  if (!lines.length) return "Nothing urgent on the board — a good day to prospect, tidy your pipeline and follow up on samples.";
  return `Here's where to focus today:\n${lines.join("\n")}`;
}

export async function planMyDay(
  userId: number,
  opts: { seeAll?: boolean; userName?: string } = {},
): Promise<{ plan: string; model: string }> {
  const d = await getDashboard(userId, opts.seeAll ?? false);

  if (!(await isAiConfigured())) {
    return { plan: fallbackPlan(d), model: "rules" };
  }

  const ctx = {
    rep: opts.userName ?? "the rep",
    counts: d.counts,
    overdueTasks: d.tasks
      .filter((t) => t.dueAt && new Date(t.dueAt).getTime() < Date.now())
      .slice(0, 10)
      .map((t) => ({ title: t.title, type: t.type, priority: t.priority, customer: t.customerName })),
    openTasks: d.tasks.slice(0, 12).map((t) => ({ title: t.title, type: t.type, priority: t.priority, due: t.dueAt, customer: t.customerName })),
    dueToReorder: d.dueReorder.slice(0, 10).map((c) => ({ name: c.name, status: c.reorderStatus, spent: c.totalSpent, next: c.predictedNextOrderAt })),
    atRiskVips: d.atRiskVips.slice(0, 8).map((c) => ({ name: c.name, stage: c.lifecycleStage, spent: c.totalSpent })),
    unassignedHighValue: d.unassigned.slice(0, 5).map((c) => ({ name: c.name, spent: c.totalSpent })),
    recentTeamNotes: d.recentNotes.slice(0, 5).map((n) => ({ on: n.customerName, by: n.authorName, note: (n.body ?? "").slice(0, 140) })),
  };

  const system =
    "You are a sales assistant inside a UK B2B professional skincare & aesthetics distributor's CRM. " +
    "Given one rep's data for today, write their 'plan for the day'. " +
    "Output: ONE short summary sentence, then a markdown bullet list of 3–6 prioritised, specific actions (most urgent first) that reference the real customer and task names from the data. " +
    "Be concrete, brief and motivating. Mention amounts when they help prioritisation. No preamble, no headings, no sign-off.";

  try {
    const out = await aiComplete(JSON.stringify(ctx), system);
    const plan = (out.text ?? "").trim();
    return { plan: plan || fallbackPlan(d), model: out.model };
  } catch {
    return { plan: fallbackPlan(d), model: "rules" };
  }
}
