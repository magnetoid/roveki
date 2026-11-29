import Link from "next/link";
import { RiArrowLeftLine } from "@/lib/icons/remix-shim";
import { requirePageUser } from "@/lib/session";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CopyButton } from "@/components/ui/copy-button";
import { JanusConnectionForm, JanusKeyControl, JanusSwitch } from "@/components/janus/admin-controls";
import { formatRelative } from "@/lib/format";
import { publicAppUrl } from "@/lib/settings";
import { janusKeyStatus } from "@/lib/janus/key";
import { getJanusSettings } from "@/lib/janus/settings";
import { toolCatalog } from "@/lib/janus/tools";

export const dynamic = "force-dynamic";

const RISK: Record<string, { label: string; hint: string; className: string }> = {
  read: { label: "Looks", hint: "Reads and changes nothing.", className: "border-slate-500/30 bg-slate-500/10 text-slate-700 dark:text-slate-300" },
  write: { label: "Changes", hint: "Happens at once, under Janus's name, and is logged.", className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" },
  risky: { label: "Asks first", hint: "Never happens until a manager approves it.", className: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300" },
};

/** Super Admin → Janus: the brain's key, its connection and its switches. Janus
 * is core, not a plugin — there is no on/off for it in Plugins. Admin only. */
export default async function AdminJanusPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">Super Admin is restricted to admin users.</div>;
  }
  const [key, settings] = await Promise.all([janusKeyStatus(), getJanusSettings()]);
  const base = (publicAppUrl() || "").replace(/\/+$/, "");
  const door = `${base || "https://your-roveki-address"}/api/janus/mcp/mcp`;
  const tools = toolCatalog();

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          <RiArrowLeftLine className="size-3.5" /> Super Admin
        </Link>
        <PageHeader
          title="Janus"
          description="Roveki's brain. Janus runs beside Roveki, does its work inside it through its own door, and asks a manager before anything risky. This page is its key, its connection and its brakes."
        >
          <Link href="/janus" className="text-sm font-medium text-primary hover:underline">
            Approvals and activity
          </Link>
        </PageHeader>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Janus&apos;s key</CardTitle>
            <CardDescription>
              What lets Janus into Roveki. Only Janus should hold it. It is separate from the staff MCP keys, and only its fingerprint is stored here.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {key.configured ? <Badge variant="outline" className={RISK.write.className}>A key is set</Badge> : <Badge variant="outline">No key yet</Badge>}
              <span className="text-muted-foreground" suppressHydrationWarning>
                {key.configured
                  ? `created ${formatRelative(key.createdAt)} · ${key.lastUsedAt ? `last used ${formatRelative(key.lastUsedAt)}` : "never used"}`
                  : "Janus cannot get in until one is generated."}
              </span>
            </div>
            <JanusKeyControl configured={key.configured} />
            <div className="space-y-1 border-t pt-3">
              <div className="text-xs font-medium text-muted-foreground">Janus&apos;s door (its MCP address)</div>
              <div className="flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 break-all rounded bg-muted px-2 py-1.5 font-mono text-xs">{door}</code>
                <CopyButton text={door} />
              </div>
              <p className="text-xs text-muted-foreground">Inside one deployment Janus reaches Roveki by its service name instead, for example http://roveki:3000/api/janus/mcp/mcp.</p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Waking Janus</CardTitle>
            <CardDescription>How Roveki reaches Janus to start its routines, on the schedule or from the “Run now” button.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <JanusConnectionForm url={settings.url} apiKeySet={settings.apiKeySet} />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Brakes</CardTitle>
          <CardDescription>Both take effect at once. Neither needs Janus to be restarted.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <JanusSwitch
            field="readOnly"
            initial={settings.readOnly}
            label="Read-only"
            hint="Janus can still look, but every change and every proposal is refused. Use this to stop it without disconnecting it."
          />
          <JanusSwitch
            field="routinesEnabled"
            initial={settings.routinesEnabled}
            label="Run routines on schedule"
            hint="Roveki wakes Janus for its routines every morning. Off, Janus only works when someone presses “Run now”."
            confirmWhen={true}
            confirmTitle="Let Janus run on a schedule?"
            confirmBody="Roveki will start Janus's routines every day without anyone asking. Each run uses paid model time. Risky actions still wait for approval."
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>What Janus can do</CardTitle>
          <CardDescription>Every tool it has, {tools.length} in all. Nothing outside this list is possible for it.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {(["read", "write", "risky"] as const).map((risk) => (
            <div key={risk}>
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <Badge variant="outline" className={RISK[risk].className}>{RISK[risk].label}</Badge>
                <span className="text-sm text-muted-foreground">{RISK[risk].hint}</span>
              </div>
              <ul className="grid gap-x-6 gap-y-1.5 text-sm md:grid-cols-2">
                {tools.filter((t) => t.risk === risk).map((t) => (
                  <li key={t.name} className="flex gap-2">
                    <span className="font-medium">{t.title}</span>
                    <code className="text-xs text-muted-foreground">{t.name}</code>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
