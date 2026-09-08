import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import { AudienceBusyError, getCampaign, scheduleCampaign, validateForSend } from "@/lib/campaigns/store";
import { processUntilDone } from "@/lib/campaigns/engine";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Schedule (body.scheduledAt in the future) or send now (no/past scheduledAt).
 * Manager+ — this is bulk outreach. Materializes the audience, then for
 * immediate sends hands the drain loop to waitUntil so progress starts at once. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp);
    const pluginOff = await guardPlugin("campaigns");
    if (pluginOff) return pluginOff;
    const id = Number((await params).id);
    const campaign = await getCampaign(id);
    if (!campaign) return NextResponse.json({ error: "not found" }, { status: 404 });
    const invalid = validateForSend(campaign);
    if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });

    const b = (await req.json().catch(() => ({}))) as { scheduledAt?: string };
    const when = b.scheduledAt ? new Date(b.scheduledAt) : null;
    if (when && Number.isNaN(when.getTime())) return NextResponse.json({ error: "Invalid date" }, { status: 400 });

    const recipients = await scheduleCampaign(id, when);
    if (recipients == null) {
      return NextResponse.json({ error: "Only drafts and scheduled campaigns can be (re)scheduled" }, { status: 400 });
    }
    await audit({
      userId: user.id,
      action: "campaign.schedule",
      entity: "campaign",
      entityId: id,
      detail: { recipients, scheduledAt: when?.toISOString() ?? "now" },
    });

    const sendingNow = !when || when.getTime() <= Date.now();
    if (sendingNow && recipients > 0) {
      const work = processUntilDone(id).catch((err) => console.error("[campaigns] immediate drain failed:", err));
      try {
        const { waitUntil } = await import("@vercel/functions");
        waitUntil(work);
      } catch {
        void work; // local dev: run detached
      }
    }
    return NextResponse.json({ ok: true, recipients, status: sendingNow ? "sending" : "scheduled" });
  } catch (err) {
    // Transient, self-resolving condition (recompute mid-run) — tell the user to
    // retry rather than hiding it behind the generic 500.
    if (err instanceof AudienceBusyError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    return handleApiError(err, { tag: "[campaigns] schedule failed:" });
  }
}
