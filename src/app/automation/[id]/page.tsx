import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/** The standalone Overview page was folded into the full-screen builder
 * (/automation/[id]/build) — Canvas / Sequence / Approvals / Enrollments now
 * live there, with the conversion funnel and goal on the Enrollments tab. Any
 * old link here lands straight in the builder. */
export default async function AutomationDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/automation/${encodeURIComponent(id)}/build`);
}
