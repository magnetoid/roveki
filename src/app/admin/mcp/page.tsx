import Link from "next/link";
import { RiArrowLeftLine, RiCheckLine, RiCloseLine } from "@/lib/icons/remix-shim";
import { requirePageUser } from "@/lib/session";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CopyButton } from "@/components/ui/copy-button";
import { McpReadOnlyToggle } from "@/components/admin/mcp-read-only-toggle";
import { McpRoleAccessCard } from "@/components/admin/mcp-role-access";
import { publicAppUrl, getMcpReadOnly, getMcpRoleAccess, getMcpApiKeyStatus } from "@/lib/settings";

export const dynamic = "force-dynamic";

/** Super Admin → MCP: workspace-wide (global) settings for the Model Context
 * Protocol server that lets Claude / Cursor / VS Code connect to the CRM.
 * Personal connection keys live in each user's Settings → Account. Admin only. */
export default async function AdminMcpPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
        Super Admin is restricted to admin users.
      </div>
    );
  }

  const [readOnly, roleAccess, keyStatus] = await Promise.all([
    getMcpReadOnly(),
    getMcpRoleAccess(),
    getMcpApiKeyStatus(),
  ]);

  const base = publicAppUrl() || "https://crm.imbaproduction.com";
  const endpoint = `${base.replace(/\/+$/, "")}/api/mcp/mcp`;

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/admin"
          className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <RiArrowLeftLine className="size-3.5" /> Super Admin
        </Link>
        <PageHeader
          title="MCP server"
          description="Global settings for the Model Context Protocol server — the endpoint AI clients (Claude, Cursor, VS Code) use to reach the CRM. These apply workspace-wide; personal connection keys live in each user's Settings → Account."
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Endpoint</CardTitle>
          <CardDescription>The single URL every MCP client connects to. Clients authenticate with a bearer token (a personal key or the workspace key).</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-md border bg-muted/40 px-2.5 py-1.5 text-xs">{endpoint}</code>
            <CopyButton text={endpoint} />
          </div>
          <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              Mode:{" "}
              <span className={`inline-flex items-center gap-1 font-medium ${readOnly ? "text-amber-600 dark:text-amber-400" : "text-emerald-600 dark:text-emerald-400"}`}>
                {readOnly ? "Read-only" : "Read + write"}
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              Workspace key:{" "}
              {keyStatus.configured ? (
                <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                  <RiCheckLine className="size-3.5" /> Configured{keyStatus.source === "env" ? " (env)" : ""}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 font-medium text-muted-foreground">
                  <RiCloseLine className="size-3.5" /> Not set
                </span>
              )}
            </span>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Write access</CardTitle>
          <CardDescription>Control whether MCP clients can change data, or only read it. Applies to every connected client, workspace-wide.</CardDescription>
        </CardHeader>
        <CardContent>
          <McpReadOnlyToggle initial={readOnly} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Who can connect</CardTitle>
          <CardDescription>Choose which user levels may generate a personal MCP key. Admins can always connect. The workspace key (a server-to-server secret) is separate and always has full access.</CardDescription>
        </CardHeader>
        <CardContent>
          <McpRoleAccessCard initial={roleAccess} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Workspace key</CardTitle>
          <CardDescription>
            An optional server-to-server key for shared/automated MCP access, independent of any user. It&apos;s set via the{" "}
            <code className="rounded bg-muted px-1 py-0.5 text-xs">MCP_API_KEY</code> environment variable (or the credentials store) and is never displayed here.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            {keyStatus.configured
              ? `A workspace key is configured (${keyStatus.source === "env" ? "environment variable" : "stored credential"}). It bypasses per-role access and — like every client — obeys the read/write mode above.`
              : "No workspace key is set. Individual users can still connect with their own personal keys (subject to the access levels above)."}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
