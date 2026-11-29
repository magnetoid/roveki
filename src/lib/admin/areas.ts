/**
 * The admin area registry — the ONE list of everywhere Super Admin can take you.
 *
 * There used to be two: a `LINKS` array on /admin and a `config` array in
 * admin-sidebar.tsx. They had already drifted — the page offered "MCP server"
 * and hid App health and Cache; the sidebar offered App health and Cache and
 * hid MCP server — so an admin's route into a screen depended on which piece of
 * chrome they happened to be reading. A directory that names fifteen areas and
 * links thirteen of them is not a directory.
 *
 * `desc` is written in the directory's register: lower-case, one line, what you
 * would DO there rather than what the page is called. It is only read by the
 * /admin card grid; the sidebar shows titles alone.
 */
import {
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
  RiRobot2Line,
  RiServerLine,
  RiSparkling2Line,
  RiStackLine,
  RiTeamLine,
  type RemixiconComponentType,
} from "@/lib/icons/remix-shim";

export interface AdminArea {
  /** Stable key — the href is the key everywhere else, but React lists want one. */
  key: string;
  title: string;
  href: string;
  icon: RemixiconComponentType;
  /** One lower-case line: what you go there to do. */
  desc: string;
}

/**
 * Ordered by how often an admin needs them, not alphabetically: people and
 * access first, then the switches, then the things you only open when something
 * looks wrong.
 */
export const ADMIN_AREAS: AdminArea[] = [
  { key: "users", title: "Users & roles", href: "/settings/users", icon: RiTeamLine, desc: "invite, deactivate, set roles" },
  { key: "roles", title: "Roles & access", href: "/admin/roles", icon: RiLockLine, desc: "what each user type sees" },
  { key: "api-keys", title: "API keys", href: "/settings/api", icon: RiKey2Line, desc: "Woo, storage & integrations" },
  { key: "plugins", title: "Plugins", href: "/admin/plugins", icon: RiPlugLine, desc: "toggle & configure features" },
  { key: "system", title: "System", href: "/admin/system", icon: RiPulseLine, desc: "sync schedule & thresholds" },
  { key: "health", title: "App health", href: "/admin/health", icon: RiHeartPulseLine, desc: "are scheduled jobs finishing?" },
  { key: "backups", title: "Backups", href: "/admin/backups", icon: RiDownloadCloud2Line, desc: "to Drive · restore in a click" },
  { key: "audit", title: "Audit log", href: "/settings/audit", icon: RiFileList2Line, desc: "every change — who and when" },
  { key: "janus", title: "Janus", href: "/admin/janus", icon: RiSparkling2Line, desc: "the brain: its key, connection & switches" },
  { key: "mcp", title: "MCP server", href: "/admin/mcp", icon: RiRobot2Line, desc: "AI-client endpoint & who may connect" },
  { key: "google", title: "Google", href: "/admin/google", icon: RiGlobalLine, desc: "Calendar, Tasks, Analytics, Drive" },
  { key: "white-label", title: "White-label", href: "/admin/white-label", icon: RiPaletteLine, desc: "name, logo & accent colour" },
  { key: "server", title: "Server & app", href: "/admin/server", icon: RiServerLine, desc: "hosting, database, services & costs" },
  { key: "cache", title: "Cache", href: "/admin/cache", icon: RiStackLine, desc: "inspect & clear cached reads" },
  { key: "errors", title: "Errors", href: "/admin/errors", icon: RiErrorWarningLine, desc: "captured runtime errors, grouped" },
  { key: "feedback", title: "Feedback", href: "/admin/feedback", icon: RiFeedbackLine, desc: "in-app bug & idea reports" },
];
