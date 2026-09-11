import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import { approveAction } from "@/lib/automation/store";
import { BULK_APPROVE_MAX } from "@/lib/automation/approvals-copy";

export const dynamic = "force-dynamic";
// Up to BULK_APPROVE_MAX sequential provider sends, each of which may also fire
// a live Omnisend consent GET. That is the same class of work as
// /api/automations/run and /api/campaigns/[id]/schedule, which both take 300 —
// left at the platform default, a batch killed mid-loop reports to the reviewer
// as a total failure while some drafts have already gone out.
export const maxDuration = 300;

/**
 * Approve a batch of drafted sends in one request — the "Approve all" button on
 * /automation/approvals.
 *
 * SEQUENTIAL, BOUNDED, AND PER-ACTION AUDITED, all three deliberately:
 *
 *   - Sequential because each approveAction() runs two criteria matches, a
 *     consent gate, a frequency-cap count and a provider send. Firing them in
 *     parallel would hand the email provider a burst it rate-limits and would
 *     race the cap counter against itself — twenty concurrent approvals each
 *     counting the sends that the other nineteen have not committed yet would
 *     let the whole batch through a cap of three.
 *
 *   - Bounded at BULK_APPROVE_MAX because that loop does real I/O per item and
 *     has to finish inside the function's lifetime. A larger queue is cleared in
 *     passes, oldest first; the button says so rather than claiming otherwise.
 *
 *   - One audit row per action, matching the single-action route, because the
 *     audit trail answers "who sent this message to this customer" — a single
 *     row saying "approved 18 things" cannot.
 *
 * Nothing here decides an outcome. approveAction() re-checks goal, exit rule,
 * consent and the cap per row and may skip one the screen showed as clear; this
 * route only tallies what it returns, and reports skipped separately from failed
 * because they are different news.
 */

const schema = z.object({
  actionIds: z
    .array(z.number().int().positive())
    .min(1, "Select at least one draft.")
    .max(BULK_APPROVE_MAX, `Approve at most ${BULK_APPROVE_MAX} drafts at a time.`),
});

export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("automation");
    if (pluginOff) return pluginOff;
    const parsed = await parseBody(req, schema);
    if (!parsed.ok) return parsed.response;
    // The same id twice is one draft; approveAction's atomic claim would refuse
    // the duplicate anyway, but as a "failed" that never happened.
    const ids = [...new Set(parsed.data.actionIds)];

    let sent = 0;
    let skipped = 0;
    let failed = 0;
    const errors: string[] = [];

    for (const actionId of ids) {
      const res = await approveAction(actionId, user.id);
      await audit({
        userId: user.id,
        action: "automation.approve",
        entity: "automation_action",
        entityId: actionId,
        detail: { ok: res.ok, bulk: true },
      });
      if (res.ok) sent++;
      else {
        if (res.outcome === "skipped") skipped++;
        else failed++;
        errors.push(res.error);
      }
    }

    // Only the first few reasons travel back: the toast shows one, and a list as
    // long as the batch is a payload nothing reads.
    return NextResponse.json({ sent, skipped, failed, errors: errors.slice(0, 3) });
  } catch (err) {
    return handleApiError(err, { tag: "[automations] bulk approval failed:" });
  }
}
