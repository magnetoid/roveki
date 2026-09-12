import { requirePageUser } from "@/lib/session";
import { listUsers } from "@/lib/auth/users";
import { isEmailConfigured } from "@/lib/messaging";
import { PageHeader } from "@/components/page-header";
import { UsersManager } from "@/components/users/users-manager";

export const dynamic = "force-dynamic";

export default async function UsersPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
        You need an admin role to manage users.
      </div>
    );
  }

  const [users, emailConfigured] = await Promise.all([listUsers(), isEmailConfigured()]);

  return (
    <div>
      <PageHeader title="Users" description="Invite staff, set each person's role (which controls what they can see and do), reset passwords and deactivate people who leave." />
      <UsersManager
        users={users.map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email,
          role: u.role,
          active: u.active,
          mfaEnabled: u.mfaEnabled,
          // Presence only — the key itself never leaves the server.
          hasMcpKey: Boolean(u.mcpKey),
          lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
          createdAt: u.createdAt ? u.createdAt.toISOString() : null,
        }))}
        currentUserId={me.id}
        emailConfigured={emailConfigured}
      />
    </div>
  );
}
