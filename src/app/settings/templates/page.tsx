import { requirePageUser } from "@/lib/session";
import { PageHeader } from "@/components/page-header";
import { TemplatesManager } from "@/components/settings/templates-manager";
import { listTemplates, seedDefaultTemplates } from "@/lib/messaging/templates-store";

export const dynamic = "force-dynamic";

export default async function TemplatesPage() {
  const me = await requirePageUser();
  if ((me.role !== "admin" && me.role !== "manager")) {
    return (
      <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
        Message templates are managed by admins and managers.
      </div>
    );
  }

  // Seed the built-in defaults on the first-ever visit (idempotent; never
  // resurrects individually-deleted templates afterwards).
  let templates = await listTemplates();
  if (templates.length === 0) {
    await seedDefaultTemplates(me.id);
    templates = await listTemplates();
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Message templates"
        description="Create reusable email, SMS, WhatsApp and Telegram templates for the inbox composer and quick actions — use {name}, {clinic} and {product} as variables."
      />
      <TemplatesManager initial={templates} />
    </div>
  );
}
