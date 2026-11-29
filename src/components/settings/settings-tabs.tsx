"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { RiArrowLeftLine } from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";
import { atLeastRole } from "@/lib/roles";
import { COST_OF_GOODS_ENABLED } from "@/lib/billing/cost-of-goods";

/** Personal (per-user) settings — reached from the avatar dropdown. */
const PERSONAL = [
  { href: "/settings/account", label: "Account" },
  { href: "/settings/email", label: "Mail" },
  { href: "/settings/calendar", label: "Calendar" },
  { href: "/settings/tasks", label: "Tasks" },
  { href: "/settings/notifications", label: "Notifications" },
  { href: "/settings/appearance", label: "Appearance" },
  { href: "/settings/preferences", label: "Preferences" },
  { href: "/settings/mcp", label: "MCP" },
];

interface Tab {
  href: string;
  label: string;
  /** Hidden unless this plugin is enabled. */
  plugin?: string;
}

/** Project-level (the connected store/project) config — admin only. */
const PROJECT_ADMIN: Tab[] = [
  { href: "/settings/project", label: "Project preferences" },
  { href: "/settings/connectors", label: "Connectors" },
  { href: "/settings/twilio", label: "Twilio" },
  { href: "/settings/domain", label: "Domain" },
  { href: "/settings/ai", label: "AI" },
  { href: "/settings/chat", label: "Chat" },
  { href: "/settings/brand", label: "Brand" },
  { href: "/settings/push", label: "Web Push", plugin: "webpush" },
  // Product costs are off (see COST_OF_GOODS_ENABLED). The page itself still
  // exists and explains why — this only takes it out of the tab strip so nobody
  // walks into a dead end. Restore this line when the switch flips back.
  ...(COST_OF_GOODS_ENABLED ? [{ href: "/settings/costs", label: "Product costs" }] : []),
  { href: "/settings/delivery", label: "Delivery" },
  { href: "/settings/data", label: "Data" },
];

/** Project tools managers can use too. */
const PROJECT_MANAGER: Tab[] = [
  { href: "/settings/tracking", label: "Tracking & popups", plugin: "tracking" },
];

/** Bulk import/export — the single home for every bulk import & export. Manager+. */
const PROJECT_DATA: Tab[] = [
  { href: "/settings/import", label: "Import" },
  { href: "/settings/export", label: "Export" },
];

/** Global config pages that physically live under /settings/* but belong to Super Admin. */
const ADMIN_PATHS = [
  "/settings/api",
  "/settings/users",
  "/settings/templates",
  "/settings/audit",
];

const PERSONAL_PATHS = PERSONAL.map((t) => t.href);

export function SettingsTabs({ role, enabledPlugins = [] }: { role?: string; enabledPlugins?: string[] }) {
  const pathname = usePathname();
  const pluginOk = (t: Tab) => !t.plugin || enabledPlugins.includes(t.plugin);

  // On a global config page, admins get a way back to Super Admin instead of tabs.
  // Non-admins who can reach one (e.g. a manager on /settings/templates) keep tabs.
  if (role === "admin" && ADMIN_PATHS.some((p) => pathname.startsWith(p))) {
    return (
      <div className="mb-6 print:hidden">
        <Link href="/admin" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <RiArrowLeftLine className="size-4" /> Super Admin
        </Link>
      </div>
    );
  }

  // Two surfaces: personal (account/email/notifications/preferences) vs project
  // (everything else). The current route decides which tab set + heading shows.
  const isPersonal = PERSONAL_PATHS.some((p) => pathname.startsWith(p));
  const heading = isPersonal ? "Personal settings" : "Project settings";
  const tabs = isPersonal
    ? PERSONAL
    : [
        ...(role === "admin" ? PROJECT_ADMIN.filter(pluginOk) : []),
        ...(atLeastRole(role, "manager") ? [...PROJECT_MANAGER.filter(pluginOk), ...PROJECT_DATA] : []),
      ];

  const isActive = (href: string) => pathname === href || pathname.startsWith(href);
  return (
    <div className="mb-6 print:hidden">
      <div className="mb-1.5 text-11 font-semibold uppercase tracking-[0.07em] text-muted-foreground">{heading}</div>
      <nav className="flex flex-wrap gap-1 border-b">
        {tabs.map((t) => (
          <Link
            key={t.href}
            href={t.href}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors",
              isActive(t.href) ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
