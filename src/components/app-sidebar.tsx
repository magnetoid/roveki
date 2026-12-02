"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ActivityIcon, BookOpenIcon, BoxIcon, Building2Icon, CalendarDaysIcon, CalendarIcon, ChartColumnIcon, ClipboardListIcon, CopyIcon, FileTextIcon, GaugeIcon, GlobeIcon, InboxIcon, LayersIcon, MapPinIcon, MegaphoneIcon, MousePointer2Icon, RotateCcwIcon, RouteIcon, SettingsIcon, ShoppingBagIcon, SparklesIcon, StickyNoteIcon, TargetIcon, UsersIcon, type LucideIcon } from "lucide-react";
import { atLeastRole, type NavSection, type Role } from "@/lib/roles";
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
  icon: LucideIcon;
  min?: Role; // minimum user level to see this item
  plugin?: string; // plugin id — item is hidden unless that plugin is enabled
  commerce?: boolean; // hidden for commerce-blind roles (canSeeCommerce is false)
}

const crm: NavItem[] = [
  { title: "My Day", href: "/dashboard", icon: ClipboardListIcon },
  // Janus is Roveki's inside brain — core, not a plugin. This is where a
  // manager approves what it asks for and sees what it has been doing.
  { title: "Janus", href: "/janus", icon: SparklesIcon, min: "manager" },
  { title: "Calendar & tasks", href: "/calendar", icon: CalendarIcon },
  { title: "Conversations", href: "/inbox", icon: InboxIcon },
  { title: "Contacts", href: "/contacts", icon: UsersIcon },
  { title: "Companies", href: "/companies", icon: Building2Icon, plugin: "companies" },
  { title: "Orders", href: "/orders", icon: ShoppingBagIcon, plugin: "store" },
  // commerce-gated: a draft's whole purpose is to become a store order, and the
  // drafts APIs deny commerce-blind roles — advertising the page to them would
  // just lead to a redirect and a 403 on every button.
  { title: "Notes", href: "/notes", icon: StickyNoteIcon, plugin: "notes" },
  { title: "Lead Finder", href: "/leads", icon: MapPinIcon, min: "sales", plugin: "leadfinder" },
  { title: "Pipeline", href: "/pipeline", icon: TargetIcon, min: "sales", plugin: "deals" },
  { title: "Invoices", href: "/invoices", icon: FileTextIcon, min: "sales", plugin: "stripe" },
  { title: "Win-back", href: "/winback", icon: RotateCcwIcon, min: "sales", plugin: "winback" },
];

const marketing: NavItem[] = [
  { title: "Automation", href: "/automation", icon: RouteIcon, min: "sales", plugin: "automation" },
  { title: "Campaigns", href: "/campaigns", icon: MegaphoneIcon, min: "sales", plugin: "campaigns" },
  { title: "Landing pages", href: "/landing-pages", icon: GlobeIcon, min: "sales", plugin: "landing-pages" },
  // Customer segmentation is a CRM/marketing tool (feeds campaigns), so a CRM role
  // keeps it even though it's commerce-blind.
  { title: "Segments & lists", href: "/segments", icon: LayersIcon, min: "sales" },
];

const analytics: NavItem[] = [
  // AI Insights — an AI-written overview of the store (reads revenue/AOV, so
  // it's commerce-gated).
  { title: "AI Insights", href: "/insights", icon: SparklesIcon, commerce: true, plugin: "ai-insights" },
  { title: "Store Pulse", href: "/", icon: GaugeIcon, plugin: "store" },
  { title: "Analytics", href: "/analytics", icon: ChartColumnIcon, plugin: "store" },
  { title: "Sales analytics", href: "/analytics/sales", icon: ActivityIcon, min: "manager", plugin: "deals" },
  { title: "Website", href: "/analytics/website", icon: MousePointer2Icon, plugin: "tracking" },
  { title: "Live", href: "/live", icon: ActivityIcon, plugin: "tracking" },
  { title: "Products", href: "/products", icon: BoxIcon, plugin: "commerce" },
  { title: "Cohorts", href: "/cohorts", icon: CalendarDaysIcon, min: "manager", plugin: "commerce" },
];

const system: NavItem[] = [
  // Connectors, "Email & calendar", Web Push and Tracking & popups live only
  // under Settings (as tabs), not the left nav.
  { title: "Deduplication", href: "/contacts/duplicates", icon: CopyIcon, min: "manager", plugin: "dedup" },
  { title: "Templates", href: "/settings/templates", icon: FileTextIcon, min: "manager" },
  // Product costs moved into the Settings tabs (project config, admin-only).
  // Personal settings live in the avatar dropdown (My account); the left-nav gear is
  // the project-level settings surface, so it's manager+.
  { title: "Project settings", href: "/settings", icon: SettingsIcon, min: "manager" },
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
  const { brandName, brandLogo, brandLogoDark, brandTagline } = useBranding();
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
        tooltip={item.title}
        className="transition-all duration-200 ease-out hover:translate-x-0.5"
      >
        <item.icon className="transition-transform duration-200 ease-out group-hover/menu-button:scale-110" />
        <span>{item.title}</span>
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
            {/* The sidebar is dark teal in both themes (look C), so it shows the
                logo made for dark grounds. Without one, the light-theme logo sits
                on a white tile, because dark ink on dark teal cannot be read. */}
            {brandLogoDark ? (
              // eslint-disable-next-line @next/next/no-img-element -- data-URL/URL brand logo
              <img src={brandLogoDark} alt={displayName} className="h-12 w-full rounded-md object-contain" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element -- data-URL/URL brand logo
              <img src={brandLogo} alt={displayName} className="h-12 w-full rounded-md bg-white object-contain p-1" />
            )}
            {brandTagline ? (
              <div className="mt-1 text-center text-xs text-sidebar-foreground/80">{brandTagline}</div>
            ) : null}
          </div>
        ) : (
          <div className="flex items-center gap-2 px-2 py-1.5 group-data-[collapsible=icon]:px-0">
            <div
              className="flex size-8.5 shrink-0 items-center justify-center rounded-lg bg-sidebar-primary font-semibold text-sidebar-primary-foreground"
              title={displayName}
            >
              {(displayName[0] ?? "D").toUpperCase()}
            </div>
            {/* The mark survives the rail; the name and strapline beside it do not. */}
            <div className="leading-tight group-data-[collapsible=icon]:hidden">
              <div className="text-sm font-semibold text-sidebar-accent-foreground">{displayName}</div>
              <div className="text-xs text-sidebar-foreground/80">Customer 360 CRM</div>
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
              <BookOpenIcon />
              <span>Help &amp; guides</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
