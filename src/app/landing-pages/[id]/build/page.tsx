import { notFound, redirect } from "next/navigation";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";
import { AccessDenied } from "@/components/access-denied";
import { getLandingPage } from "@/lib/landing/store";
import { publicBaseUrl } from "@/lib/settings";
import { LandingBuilder } from "@/components/landing/landing-builder";

export const dynamic = "force-dynamic";

/** Full-screen landing-page builder — a checklist (Content → Lead form → SEO →
 * Publish) with a Publish button gated on a designed page + a valid slug. Only
 * editable while draft/archived; a published page redirects to its detail view.
 * The app-shell keeps its top bar and hides the sidebar for /landing-pages/{id}/build. */
export default async function LandingBuildPage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await isPluginEnabled("landing-pages"))) return <PluginDisabled title="Landing pages" name="Landing pages" />;
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "sales")) return <AccessDenied title="Landing pages" min="sales" />;

  const id = Number((await params).id);
  if (!Number.isFinite(id)) notFound();

  const page = await getLandingPage(id);
  if (!page) notFound();
  if (page.status === "published") redirect(`/landing-pages/${id}`);

  const base = (await publicBaseUrl()) || "";

  return (
    <LandingBuilder
      page={page}
      publicBase={base}
      canPublish={atLeastRole(me.role, "manager")}
    />
  );
}
