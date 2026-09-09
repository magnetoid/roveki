"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  RiArrowLeftLine,
  RiDownloadCloud2Line,
  RiErrorWarningLine,
  RiFeedbackLine,
  RiFileList2Line,
  RiGlobalLine,
  RiHeartPulseLine,
  RiKey2Line,
  RiLockLine,
  RiPaletteLine,
  RiPlugLine,
  RiPulseLine,
  RiServerLine,
  RiStackLine,
  RiShieldCheckLine,
  RiTeamLine,
  type RemixiconComponentType,
} from "@/lib/icons/remix-shim";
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

interface AdminNavItem {
  title: string;
  href: string;
  icon: RemixiconComponentType;
}

const overview: AdminNavItem[] = [{ title: "Overview", href: "/admin", icon: RiShieldCheckLine }];

const config: AdminNavItem[] = [
  { title: "Users & roles", href: "/settings/users", icon: RiTeamLine },
  { title: "Roles & access", href: "/admin/roles", icon: RiLockLine },
  { title: "API keys", href: "/settings/api", icon: RiKey2Line },
  { title: "Plugins", href: "/admin/plugins", icon: RiPlugLine },
  { title: "Google", href: "/admin/google", icon: RiGlobalLine },
  { title: "White-label", href: "/admin/white-label", icon: RiPaletteLine },
  { title: "System", href: "/admin/system", icon: RiPulseLine },
  { title: "App health", href: "/admin/health", icon: RiHeartPulseLine },
  { title: "Server & app", href: "/admin/server", icon: RiServerLine },
  { title: "Cache", href: "/admin/cache", icon: RiStackLine },
  { title: "Errors", href: "/admin/errors", icon: RiErrorWarningLine },
  { title: "Feedback", href: "/admin/feedback", icon: RiFeedbackLine },
  { title: "Backups", href: "/admin/backups", icon: RiDownloadCloud2Line },
  { title: "Audit log", href: "/settings/audit", icon: RiFileList2Line },
];

/** Routes that should render the admin chrome instead of the main app sidebar. */
export const ADMIN_ROUTES = ["/admin", ...config.map((c) => c.href)];

export function isAdminRoute(pathname: string): boolean {
  return ADMIN_ROUTES.some((href) => pathname === href || pathname.startsWith(href + "/")) || pathname.startsWith("/admin");
}

/** The Super Admin panel's own sidebar — its own links plus a way back to the app. */
export function AdminSidebar() {
  const pathname = usePathname();
  const isActive = (href: string) => (href === "/admin" ? pathname === "/admin" : pathname.startsWith(href));

  const renderItem = (item: AdminNavItem) => (
    <SidebarMenuItem key={item.href}>
      <SidebarMenuButton
        render={<Link href={item.href} />}
        isActive={isActive(item.href)}
        className="transition-all duration-200 ease-out hover:translate-x-0.5"
      >
        <item.icon className="transition-transform duration-200 ease-out group-hover/menu-button:scale-110" />
        <span>{item.title}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );

  return (
    <Sidebar className="print:hidden">
      <SidebarHeader>
        <div className="flex items-center gap-2 px-2 py-1.5">
          <div className="flex size-8 items-center justify-center rounded-md bg-primary font-semibold text-primary-foreground">
            <RiShieldCheckLine className="size-4" />
          </div>
          <div className="leading-tight">
            <div className="text-sm font-semibold">Super Admin</div>
            <div className="text-xs text-muted-foreground">Roveki CRM</div>
          </div>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>{overview.map(renderItem)}</SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel>Configuration</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>{config.map(renderItem)}</SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton render={<Link href="/" />} className="text-muted-foreground hover:text-foreground">
              <RiArrowLeftLine />
              <span>Back to app</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
