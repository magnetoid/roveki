import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { isPluginEnabled } from "@/lib/plugins";
import { PluginDisabled } from "@/components/plugin-disabled";
import { AccessDenied } from "@/components/access-denied";
import { getLandingPage } from "@/lib/landing/store";
import { LandingDesigner } from "@/components/landing/landing-designer";

export const dynamic = "force-dynamic";

export default async function LandingDesignPage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await isPluginEnabled("landing-pages"))) return <PluginDisabled title="Landing pages" name="Landing pages" />;
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "sales")) return <AccessDenied title="Landing pages" min="sales" />;

  const id = Number((await params).id);
  if (!Number.isFinite(id)) notFound();
  const page = await getLandingPage(id);
  if (!page) notFound();

  return (
    <LandingDesigner
      id={page.id}
      name={page.name}
      html={page.html}
      css={page.css}
      doc={page.doc ?? null}
      isBlank={!page.doc && !page.html.trim()}
    />
  );
}
