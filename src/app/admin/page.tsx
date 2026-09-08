import Link from "next/link";
import {
  RiArrowRightSLine,
  RiDownloadCloud2Line,
  RiErrorWarningLine,
  RiFeedbackLine,
  RiFileList2Line,
  RiGlobalLine,
  RiKey2Line,
  RiPaletteLine,
  RiPlugLine,
  RiPulseLine,
  RiRobot2Line,
  RiServerLine,
  RiShieldCheckLine,
  RiTeamLine,
} from "@/lib/icons/remix-shim";
import { requirePageUser } from "@/lib/session";
import { getClient } from "@/db";
import { isSimulationMode } from "@/lib/settings";
import { PageHeader } from "@/components/page-header";
import { SimulationToggle } from "@/components/admin/simulation-toggle";
import { AreaChart } from "@/components/tremor/area-chart";
import { getUsageOverview } from "@/lib/admin/usage";
import { formatDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

const LINKS = [
  { title: "Users & roles", href: "/settings/users", icon: RiTeamLine, desc: "Invite, deactivate, set roles" },
  { title: "Roles & access", href: "/admin/roles", icon: RiShieldCheckLine, desc: "Control what each user type can see" },
  { title: "API keys", href: "/settings/api", icon: RiKey2Line, desc: "WooCommerce, storage & integration keys" },
  { title: "Plugins", href: "/admin/plugins", icon: RiPlugLine, desc: "Modular features — toggle & configure (Stripe…)" },
  { title: "MCP server", href: "/admin/mcp", icon: RiRobot2Line, desc: "AI-client endpoint, read/write mode & who can connect" },
  { title: "Google", href: "/admin/google", icon: RiGlobalLine, desc: "One home for every Google connection — Calendar, Tasks, Analytics, Drive" },
  { title: "White-label", href: "/admin/white-label", icon: RiPaletteLine, desc: "Your name, logo, favicon, accent colour & Kaisha avatar" },
  { title: "System", href: "/admin/system", icon: RiPulseLine, desc: "Sync schedule, thresholds & recent runs" },
  { title: "Server & app", href: "/admin/server", icon: RiServerLine, desc: "Hosting, database, storage, services, costs & structure" },
  { title: "Backups", href: "/admin/backups", icon: RiDownloadCloud2Line, desc: "Full + incremental to Google Drive, one-click restore" },
  { title: "Errors", href: "/admin/errors", icon: RiErrorWarningLine, desc: "Captured runtime errors, grouped & deduped" },
  { title: "Feedback", href: "/admin/feedback", icon: RiFeedbackLine, desc: "In-app bug / issue / idea reports, with context" },
  { title: "Audit log", href: "/settings/audit", icon: RiFileList2Line, desc: "Every change — who and when" },
];

async function count(sql: string): Promise<number | null> {
  try {
    const { rows } = await getClient().query(sql, []);
    return Number(rows[0]?.n ?? 0);
  } catch {
    return null;
  }
}

function Stat({ label, value }: { label: string; value: string | number | null }) {
  return (
    <div className="rounded-lg border bg-card p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-lg font-semibold tabular-nums">{value ?? "—"}</div>
    </div>
  );
}

export default async function AdminPage() {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
        Super Admin is restricted to admin users.
      </div>
    );
  }

  const [users, customers, orders, enriched, simulation, usage] = await Promise.all([
    count("select count(*)::int n from users"),
    count("select count(*)::int n from customer_metrics"),
    count("select count(*)::int n from woo_orders"),
    count("select count(*)::int n from omnisend_contacts"),
    isSimulationMode(),
    getUsageOverview(),
  ]);

  const roleTint: Record<string, string> = {
    admin: "bg-primary/10 text-primary",
    manager: "bg-blue-500/10 text-blue-600 dark:text-blue-400",
    sales: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
    support: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Super Admin"
        description="Manage administration, integrations and the audit log from one place. Admin only."
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Users" value={users} />
        <Stat label="Customers" value={customers} />
        <Stat label="Orders" value={orders} />
        <Stat label="Omnisend-enriched" value={enriched} />
      </div>

      {/* App-wide usage & activity, derived from the audit log (§19). */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold">Usage &amp; activity</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Active today" value={usage.activeToday} />
          <Stat label="Active users (7d)" value={usage.active7d} />
          <Stat label="Events (7d)" value={usage.totalEvents7d} />
          <Stat label="Logins (7d)" value={usage.logins7d} />
        </div>

        <div className="rounded-lg border bg-card p-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-medium">Daily activity</span>
            <span className="text-xs text-muted-foreground">last 30 days · {usage.totalEvents30d.toLocaleString()} events</span>
          </div>
          <AreaChart data={usage.daily} height={200} />
        </div>

        <div className="grid gap-3 lg:grid-cols-2">
          <div className="rounded-lg border bg-card p-4">
            <div className="mb-3 text-xs font-medium">By user · last 30 days</div>
            {usage.perUser.length === 0 ? (
              <p className="text-sm text-muted-foreground">No recorded activity yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="pb-2 font-medium">User</th>
                      <th className="pb-2 text-right font-medium">7d</th>
                      <th className="pb-2 text-right font-medium">30d</th>
                      <th className="pb-2 text-right font-medium">Last active</th>
                    </tr>
                  </thead>
                  <tbody>
                    {usage.perUser.map((u) => (
                      <tr key={u.userId ?? u.email} className="border-b last:border-0">
                        <td className="py-2">
                          <div className="flex items-center gap-2">
                            <span className="font-medium">{u.name || u.email || "—"}</span>
                            {u.role ? (
                              <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${roleTint[u.role] ?? "bg-muted text-muted-foreground"}`}>
                                {u.role}
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="py-2 text-right tabular-nums">{u.events7d.toLocaleString()}</td>
                        <td className="py-2 text-right tabular-nums">{u.events30d.toLocaleString()}</td>
                        <td className="py-2 text-right text-xs text-muted-foreground">
                          {u.lastActive ? formatDateTime(u.lastActive) : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="rounded-lg border bg-card p-4">
            <div className="mb-3 text-xs font-medium">Top actions · last 30 days</div>
            {usage.topActions.length === 0 ? (
              <p className="text-sm text-muted-foreground">No recorded activity yet.</p>
            ) : (
              <ul className="space-y-2">
                {usage.topActions.map((a) => {
                  const max = usage.topActions[0]?.count || 1;
                  return (
                    <li key={a.action} className="space-y-1">
                      <div className="flex items-center justify-between text-sm">
                        <span className="font-mono text-xs">{a.action}</span>
                        <span className="tabular-nums text-muted-foreground">{a.count.toLocaleString()}</span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full bg-primary/60" style={{ width: `${Math.round((a.count / max) * 100)}%` }} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </section>

      <SimulationToggle enabled={simulation} />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {LINKS.map((l) => (
          <Link
            key={l.href}
            href={l.href}
            className="group flex items-start gap-3 rounded-lg border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-muted/40"
          >
            <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
              <l.icon className="size-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1 font-medium">
                {l.title}
                <RiArrowRightSLine className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
              </span>
              <span className="block text-sm text-muted-foreground">{l.desc}</span>
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}
