"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  RiArrowLeftLine,
  RiShieldCheckLine,
  type RemixiconComponentType,
} from "@/lib/icons/remix-shim";
import { ADMIN_AREAS } from "@/lib/admin/areas";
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

/**
 * The sidebar and the /admin directory read the SAME registry. They used to keep
 * two hand-written lists, which had already drifted — the sidebar hid MCP server
 * and the page hid App health and Cache, so which screens existed depended on
 * which piece of chrome you were looking at.
 */
const config: AdminNavItem[] = ADMIN_AREAS.map((a) => ({ title: a.title, href: a.href, icon: a.icon }));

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
