"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { RiBarChartLine, RiBookOpenLine, RiBox3Line, RiBuilding2Line, RiCalendar2Line, RiCalendarEventLine, RiClipboardLine, RiCursorLine, RiDashboardLine, RiFileCopyLine, RiFileTextLine, RiGlobalLine, RiInboxLine, RiLoopLeftLine, RiMapPinLine, RiMegaphoneLine, RiRouteLine, RiSettings3Line, RiShoppingBag3Line, RiSparkling2Line, RiStackLine, RiStickyNoteLine, RiTargetLine, RiPulseLine, RiTeamLine, type RemixiconComponentType } from "@/lib/icons/remix-shim";
import { atLeastRole, type NavSection, type Role } from "@/lib/roles";
import { KaishaAvatar } from "@/components/kaisha-avatar";
import { useBranding } from "@/components/branding-provider";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar";

interface NavItem {
  title: string;
  href: string;
  icon: RemixiconComponentType;
  min?: Role; // minimum user level to see this item
  plugin?: string; // plugin id — item is hidden unless that plugin is enabled
  commerce?: boolean; // hidden for commerce-blind roles (canSeeCommerce is false)
  avatar?: boolean; // render Kaisha's avatar (+ branded aiName) instead of the icon
}

const crm: NavItem[] = [
  { title: "My Day", href: "/dashboard", icon: RiClipboardLine },
  // Kaisha's chat copilot. Her /api/agent backend reads store revenue/AOV, so it's
  // commerce-gated; the nav shows her branded avatar instead of a generic icon.
  { title: "Kaisha", href: "/kaisha", icon: RiSparkling2Line, commerce: true, avatar: true },
  { title: "Calendar & tasks", href: "/calendar", icon: RiCalendarEventLine },
  { title: "Conversations", href: "/inbox", icon: RiInboxLine },
  { title: "Contacts", href: "/contacts", icon: RiTeamLine },
  { title: "Companies", href: "/companies", icon: RiBuilding2Line, plugin: "companies" },
  { title: "Orders", href: "/orders", icon: RiShoppingBag3Line },
  // commerce-gated: a draft's whole purpose is to become a store order, and the
  // drafts APIs deny commerce-blind roles — advertising the page to them would
  // just lead to a redirect and a 403 on every button.
  { title: "Notes", href: "/notes", icon: RiStickyNoteLine, plugin: "notes" },
  { title: "Lead Finder", href: "/leads", icon: RiMapPinLine, min: "sales", plugin: "leadfinder" },
  { title: "Pipeline", href: "/pipeline", icon: RiTargetLine, min: "sales", plugin: "deals" },
  { title: "Invoices", href: "/invoices", icon: RiFileTextLine, min: "sales", plugin: "stripe" },
  { title: "Win-back", href: "/winback", icon: RiLoopLeftLine, min: "sales", plugin: "winback" },
];

const marketing: NavItem[] = [
  { title: "Automation", href: "/automation", icon: RiRouteLine, min: "sales", plugin: "automation" },
  { title: "Campaigns", href: "/campaigns", icon: RiMegaphoneLine, min: "sales", plugin: "campaigns" },
  { title: "Landing pages", href: "/landing-pages", icon: RiGlobalLine, min: "sales", plugin: "landing-pages" },
  // Customer segmentation is a CRM/marketing tool (feeds campaigns), so a CRM role
  // keeps it even though it's commerce-blind.
  { title: "Segments & lists", href: "/segments", icon: RiStackLine, min: "sales" },
];

const analytics: NavItem[] = [
  // AI Insights — Kaisha's AI overview of the store (reads revenue/AOV, so it's
  // commerce-gated). Her chat copilot lives in the CRM group + the page header.
  { title: "AI Insights", href: "/insights", icon: RiSparkling2Line, commerce: true, plugin: "ai-insights" },
  { title: "Store Pulse", href: "/", icon: RiDashboardLine },
  { title: "Analytics", href: "/analytics", icon: RiBarChartLine },
  { title: "Sales analytics", href: "/analytics/sales", icon: RiPulseLine, min: "manager", plugin: "deals" },
  { title: "Website", href: "/analytics/website", icon: RiCursorLine, plugin: "tracking" },
  { title: "Live", href: "/live", icon: RiPulseLine, plugin: "tracking" },
  { title: "Products", href: "/products", icon: RiBox3Line, plugin: "commerce" },
  { title: "Cohorts", href: "/cohorts", icon: RiCalendar2Line, min: "manager", plugin: "commerce" },
];

const system: NavItem[] = [
  // Connectors, "Email & calendar", Web Push and Tracking & popups live only
  // under Settings (as tabs), not the left nav.
  { title: "Deduplication", href: "/contacts/duplicates", icon: RiFileCopyLine, min: "manager", plugin: "dedup" },
  { title: "Templates", href: "/settings/templates", icon: RiFileTextLine, min: "manager" },
  // Product costs moved into the Settings tabs (project config, admin-only).
  // Personal settings live in the avatar dropdown (My account); the left-nav gear is
  // the project-level settings surface, so it's manager+.
  { title: "Project settings", href: "/settings", icon: RiSettings3Line, min: "manager" },
];

export function AppSidebar({
  role,
  companyName,
  enabledPlugins = [],
  sections,
  commerce = true,
}: {
  role?: string;
  companyName?: string;
  enabledPlugins?: string[];
  /** Which nav sections this user's role may see (managed in Super Admin → Roles).
   * Undefined = show everything (each item still honours its own min/plugin gate). */
  sections?: Partial<Record<NavSection, boolean>>;
  /** canSeeCommerce for this role — items flagged `commerce` hide when false. */
  commerce?: boolean;
}) {
  const pathname = usePathname();
  const { brandName, brandLogo, brandLogoDark, brandTagline, aiName } = useBranding();
  const displayName = brandName || companyName?.trim() || "Roveki CRM";
  // /contacts is exact-match so it doesn't double-highlight with Deduplication
  // (/contacts/duplicates) — detail pages (/contacts/<key>) still count via prefix.
  const isActive = (href: string) =>
    href === "/" || href === "/settings" || href === "/analytics"
      ? pathname === href
      : href === "/contacts"
        ? pathname === href || (pathname.startsWith("/contacts/") && !pathname.startsWith("/contacts/duplicates"))
        : href === "/deals"
          ? pathname.startsWith("/deals") || pathname.startsWith("/pipeline")
          : pathname.startsWith(href);
  const visible = (items: NavItem[]) =>
    items.filter(
      (i) =>
        (!i.min || atLeastRole(role, i.min)) &&
        (!i.plugin || enabledPlugins.includes(i.plugin)) &&
        (!i.commerce || commerce),
    );
  const sectionOn = (s: NavSection) => sections?.[s] !== false;

  const renderItem = (item: NavItem) => (
    <SidebarMenuItem key={item.href}>
      <SidebarMenuButton
        render={<Link href={item.href} />}
        isActive={isActive(item.href)}
        // In icon mode the <span> below is hidden, so this tooltip IS the label.
        // Without it a collapsed rail is ten unnamed glyphs. Shown only while
        // collapsed — the primitive suppresses it when the label is visible.
        tooltip={item.avatar ? aiName || item.title : item.title}
        className="transition-all duration-200 ease-out hover:translate-x-0.5"
      >
        {item.avatar ? (
          <KaishaAvatar className="size-4 rounded-[5px] transition-transform duration-200 ease-out group-hover/menu-button:scale-110" />
        ) : (
          <item.icon className="transition-transform duration-200 ease-out group-hover/menu-button:scale-110" />
        )}
        <span>{item.avatar ? aiName || item.title : item.title}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );

  // A section is shown only when the role may see it AND it has at least one
  // item after min/plugin filtering (no empty group headers).
  const renderGroup = (label: string, items: NavItem[], section: NavSection) => {
    if (!sectionOn(section)) return null;
    const vis = visible(items);
    if (vis.length === 0) return null;
    return (
      <SidebarGroup>
        <SidebarGroupLabel>{label}</SidebarGroupLabel>
        <SidebarGroupContent>
          <SidebarMenu>{vis.map(renderItem)}</SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    );
  };

  return (
    // collapsible="icon" rather than the default "offcanvas": collapsing should
    // narrow the nav to a rail of icons, not remove it. Offcanvas hides the app's
    // only means of navigation, so the way back is a control that is itself no
    // longer on screen.
    <Sidebar collapsible="icon" className="print:hidden">
      <SidebarHeader>
        {brandLogo ? (
          // Full-width white-label logo, with an optional tagline underneath.
          <div className="px-2 py-1.5 group-data-[collapsible=icon]:hidden">
            {/* Light logo in light theme; dark-mode variant (or the same logo) in dark
                theme. Both render; CSS toggles by the html.dark class so there's no flash. */}
            {/* eslint-disable-next-line @next/next/no-img-element -- data-URL/URL brand logo */}
            <img src={brandLogo} alt={displayName} className="h-12 w-full rounded-md object-contain dark:hidden" />
            {/* eslint-disable-next-line @next/next/no-img-element -- data-URL/URL brand logo */}
            <img src={brandLogoDark ?? brandLogo} alt={displayName} className="hidden h-12 w-full rounded-md object-contain dark:block" />
            {brandTagline ? (
              <div className="mt-1 text-center text-xs text-muted-foreground">{brandTagline}</div>
            ) : null}
          </div>
        ) : (
          <div className="flex items-center gap-2 px-2 py-1.5 group-data-[collapsible=icon]:px-0">
            <div
              className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary font-bold text-primary-foreground"
              title={displayName}
            >
              {(displayName[0] ?? "D").toUpperCase()}
            </div>
            {/* The mark survives the rail; the name and strapline beside it do not. */}
            <div className="leading-tight group-data-[collapsible=icon]:hidden">
              <div className="text-sm font-black">{displayName}</div>
              <div className="text-xs text-muted-foreground">Customer 360 CRM</div>
            </div>
          </div>
        )}
      </SidebarHeader>
      <SidebarContent>
        {renderGroup("CRM", crm, "crm")}
        {renderGroup("Marketing", marketing, "marketing")}
        {renderGroup("Analytics", analytics, "analytics")}
        {renderGroup("System", system, "system")}
      </SidebarContent>
      {/* Help sits OUTSIDE renderGroup on purpose. Every nav group can be hidden
          per role in Super Admin → Roles, and "system" is off by default for
          sales, crm and support — three of the five roles. Documentation that
          three roles cannot find is worse than no documentation. */}
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              render={<Link href="/help" />}
              isActive={pathname === "/help" || pathname.startsWith("/help/")}
              tooltip="Help & guides"
            >
              <RiBookOpenLine />
              <span>Help &amp; guides</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
