import { PageHeader } from "@/components/page-header";
import { roleLabel, type Role } from "@/lib/roles";

/** Shown in place of a page the current user's role can't access. Keeps the
 * PageHeader so the blocked view matches PluginDisabled's layout. */
export function AccessDenied({ title, min }: { title: string; min: Role }) {
  return (
    <div>
      <PageHeader title={title} />
      <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
        You need the <strong>{roleLabel(min)}</strong> role or higher to view this page. An admin can
        change roles in Settings → Users &amp; roles.
      </div>
    </div>
  );
}
