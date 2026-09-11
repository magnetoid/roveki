import Link from "next/link";
import { RiArrowLeftLine } from "@/lib/icons/remix-shim";
import { PageHeader } from "@/components/page-header";
import { getApprovalsQueue } from "@/lib/automation/approvals-queue";
import { approvalsHeadline, approvalsSupport, capNote, oldestState } from "@/lib/automation/approvals-copy";
import { Answer, DataHealth } from "@/components/briefing/primitives";
import { ApprovalsPanel } from "@/components/automation/approvals-panel";
import { formatRelative } from "@/lib/format";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { AccessDenied } from "@/components/access-denied";

export const dynamic = "force-dynamic";

/**
 * The approval queue, as a decision rather than a list.
 *
 * The page opens with what is waiting and what will happen to it — including
 * the rows that will NOT send when approved, which is the one thing a reviewer
 * clicking down a queue cannot see from the drafts themselves. Those flags are
 * predictions read off the local consent mirrors; approveAction() re-checks for
 * real at send time, so the wording is "will skip", never "blocked".
 *
 * The header carries no `description`: the approval-first rule it used to state
 * is now the first sentence of the answer's support line, where the counts it
 * governs are, and printing it in both places would say it twice.
 */
export default async function AutomationApprovalsPage() {
  if (!(await isPluginEnabled("automation"))) return <PluginDisabled title="Approvals" name="Automation" />;
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "sales")) return <AccessDenied title="Approvals" min="sales" />;
  const { rows, totals, oldestCreatedAt } = await getApprovalsQueue();

  return (
    <div className="space-y-5">
      <Link href="/automation" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <RiArrowLeftLine className="size-4" /> Automations
      </Link>
      <PageHeader title="Approvals" />

      <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:gap-6">
        <Answer
          eyebrow={`Waiting on you${oldestCreatedAt ? ` · oldest drafted ${formatRelative(oldestCreatedAt)}` : ""}`}
          lead={approvalsHeadline(totals)}
          support={approvalsSupport(totals)}
        />
        <div className="hidden w-px self-stretch bg-border sm:block" aria-hidden />
        <DataHealth
          rows={[
            {
              label: "Oldest draft",
              age: oldestCreatedAt ? formatRelative(oldestCreatedAt) : "none",
              state: oldestState(totals.oldestDays),
            },
            { label: "Flows drafting", age: String(totals.flows), state: "ok" },
            {
              label: "Consent blocks",
              age: String(totals.doNotContact + totals.unsubscribed),
              state: totals.doNotContact + totals.unsubscribed > 0 ? "stale" : "ok",
            },
          ]}
          note={capNote(totals.cap)}
        />
      </div>

      {/* Oldest first and deliberately ungrouped: the flow name repeats on every
          card so any single one can be understood without a section header, and a
          flagged row keeps its place rather than sorting itself to the bottom. */}
      <ApprovalsPanel actions={rows} showAutomationName showApproveAll emptyVariant="page" />
    </div>
  );
}
