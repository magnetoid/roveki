import { requirePageUser } from "@/lib/session";
import { getClient } from "@/db";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { McpKeyManager } from "@/components/users/mcp-key-manager";
import { getUserById } from "@/lib/auth/users";
import { publicAppUrl, getMcpReadOnly, getMcpRoleAccess } from "@/lib/settings";
import { roleCanUseMcp } from "@/lib/roles";
import { isStoreOn } from "@/lib/plugins";
import { MCP_TOOLS } from "@/lib/mcp/catalog";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

interface AgentAction {
  action: string;
  entity: string | null;
  entityId: string | null;
  detail: Record<string, unknown> | null;
  createdAt: string | Date;
}

/** Personal settings → MCP: everything about connecting AI clients (Claude,
 * Cursor, VS Code) to the CRM with YOUR key — status, key management with
 * copyable connection strings, what a connected client can do, whether your
 * client has actually connected, and what it has done on your behalf. */
export default async function McpSettingsPage() {
  const user = await requirePageUser();
  if (!user) return null;

  const [full, mcpReadOnly, mcpAccess, storeOn, recent] = await Promise.all([
    getUserById(user.id),
    getMcpReadOnly(),
    getMcpRoleAccess(),
    isStoreOn(),
    getClient()
      .query(
        `select action, entity, entity_id, detail, created_at
           from audit_log
          where user_id = $1 and detail->>'via' = 'agent'
          order by id desc limit 10`,
        [user.id],
      )
      .then((r) =>
        r.rows.map((row) => ({
          action: String(row.action),
          entity: (row.entity as string | null) ?? null,
          entityId: (row.entity_id as string | null) ?? null,
          detail: (row.detail as Record<string, unknown> | null) ?? null,
          createdAt: row.created_at as string,
        })),
      )
      .catch(() => [] as AgentAction[]),
  ]);

  const maskedKey = full?.mcpKey ? `mcp_…${full.mcpKey.slice(-4)}` : null;
  const lastUsedAt = full?.mcpKeyLastUsedAt ?? null;
  const connectUrl = `${publicAppUrl() || "https://crm.imbaproduction.com"}/api/mcp/mcp`;
  const canUseMcp = roleCanUseMcp(user.role, mcpAccess);

  const statusTile = (label: string, value: string, tone: "ok" | "warn" | "muted") => (
    <div className="rounded-xl border bg-card p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div
        className={cn(
          "mt-0.5 text-sm font-medium",
          tone === "ok" && "text-emerald-600 dark:text-emerald-400",
          tone === "warn" && "text-amber-600 dark:text-amber-400",
        )}
      >
        {value}
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="MCP access"
        description="Connect Claude, Cursor, VS Code or any MCP client to the CRM with your personal key — and see exactly what a connected AI client can see and do."
      />

      <div className="grid max-w-3xl grid-cols-2 gap-3 sm:grid-cols-4">
        {statusTile("Your access", canUseMcp ? "Allowed" : "Not allowed", canUseMcp ? "ok" : "warn")}
        {statusTile("Server mode", mcpReadOnly ? "Read-only" : "Read + write", mcpReadOnly ? "warn" : "ok")}
        {statusTile("Your key", maskedKey ?? "None yet", maskedKey ? "ok" : "muted")}
        {statusTile(
          "Last used",
          lastUsedAt ? formatDateTime(lastUsedAt) : maskedKey ? "Never" : "—",
          lastUsedAt ? "ok" : "muted",
        )}
      </div>

      <div className="grid max-w-3xl gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Your connection</CardTitle>
            <CardDescription>
              Generate a key for one-click install links and ready-to-paste configs, copy the connection string with
              your current token any time, and rotate or revoke without affecting anyone else.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <McpKeyManager
              maskedKey={maskedKey}
              connectUrl={connectUrl}
              readOnly={mcpReadOnly}
              canManage={user.role === "admin"}
              canUseMcp={canUseMcp}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">What a connected client can do</CardTitle>
            <CardDescription>
              The CRM tools your AI client gets. Write tools act as you and are audited
              {mcpReadOnly ? " — currently disabled by the workspace's read-only mode." : "."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-border/60">
              {MCP_TOOLS.filter((t) => storeOn || !t.store).map((t) => {
                const disabled = t.write && mcpReadOnly;
                return (
                  <li key={t.name} className={cn("flex items-start gap-3 py-2", disabled && "opacity-50")}>
                    <span
                      className={cn(
                        "mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-2xs font-semibold uppercase tracking-[0.07em]",
                        t.write
                          ? "bg-amber-500/10 text-amber-700 dark:text-amber-400"
                          : "bg-sky-500/10 text-sky-700 dark:text-sky-400",
                      )}
                    >
                      {t.write ? "write" : "read"}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">
                        {t.title} <code className="ml-1 rounded bg-muted px-1 py-0.5 font-mono text-2xs text-muted-foreground">{t.name}</code>
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {t.description}
                        {disabled ? " (disabled while read-only)" : ""}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Recent AI actions in your name</CardTitle>
            <CardDescription>
              The latest audited writes performed on your behalf by a connected AI client (MCP) or the in-app copilot.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {recent.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing yet — AI-performed notes, tasks and tags will appear here.</p>
            ) : (
              <ul className="divide-y divide-border/60">
                {recent.map((a, i) => (
                  <li key={i} className="flex items-baseline justify-between gap-3 py-2">
                    <span className="min-w-0 text-sm">
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{a.action}</code>
                      {a.detail?.customerKey ? (
                        <span className="ml-2 truncate text-xs text-muted-foreground">{String(a.detail.customerKey)}</span>
                      ) : a.entityId ? (
                        <span className="ml-2 truncate text-xs text-muted-foreground">{a.entityId}</span>
                      ) : null}
                      {a.detail?.tag ? <span className="ml-1 text-xs text-muted-foreground">“{String(a.detail.tag)}”</span> : null}
                    </span>
                    <span suppressHydrationWarning className="shrink-0 text-xs text-muted-foreground">
                      {formatDateTime(a.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
