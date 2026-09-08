import { AgentChat } from "@/components/agent/agent-chat";
import { requirePageUser } from "@/lib/session";
import { canSeeCommerce } from "@/lib/roles";
import { getRoleAccess } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default async function KaishaPage() {
  const user = await requirePageUser();
  // Mirrors /api/agent's gate (Kaisha's tools read store revenue) — without it a
  // commerce-blind role reaches a chat whose every message 403s (audit R1). The
  // nav hides the item too; this covers direct URLs and the ⌘K quick-nav.
  if (!canSeeCommerce(user.role, await getRoleAccess())) {
    return (
      <div className="flex h-[calc(100dvh-7rem)] items-center justify-center">
        <p className="text-sm text-muted-foreground">
          The assistant isn&apos;t available for your role — it works with store commerce data.
        </p>
      </div>
    );
  }
  return (
    <div className="flex h-[calc(100dvh-7rem)] flex-col gap-4">
      <div className="min-h-0 flex-1">
        <AgentChat />
      </div>
    </div>
  );
}
