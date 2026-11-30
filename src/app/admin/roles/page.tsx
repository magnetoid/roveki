import { requirePageUser } from "@/lib/session";
import { getRoleAccess, getMcpRoleAccess } from "@/lib/settings";
import { RoleAccessMatrix } from "@/components/admin/role-access-matrix";
import { McpRoleAccessCard } from "@/components/admin/mcp-role-access";

export const dynamic = "force-dynamic";

export default async function RolesPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
        Role management is restricted to admin users.
      </div>
    );
  }
  const [access, mcpAccess] = await Promise.all([getRoleAccess(), getMcpRoleAccess()]);
  return (
    <div className="space-y-8">
      <div className="space-y-6">
        <div>
          <h1 className="font-heading text-3xl font-semibold tracking-tight text-heading">Roles &amp; access</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Choose which parts of the app each user type sees. Assign a person&apos;s user type under Users &amp; roles;
            this controls what each type can reach.
          </p>
        </div>
        <RoleAccessMatrix initial={access} />
      </div>
      <McpRoleAccessCard initial={mcpAccess} />
    </div>
  );
}
