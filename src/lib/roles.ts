/** User levels & role helpers — pure (no DB), safe to import in client components. */
export type Role = "admin" | "manager" | "sales" | "crm" | "support";
export const ROLES: Role[] = ["admin", "manager", "sales", "crm", "support"];

export function isRole(v: string): v is Role {
  return (ROLES as string[]).includes(v);
}

/** User levels (highest → lowest). `rank` defines the access hierarchy. `crm` sits
 * at the sales rank (so it keeps deals/pipeline/campaigns) but is COMMERCE-BLIND —
 * see `canSeeCommerce`; the store analytics side is orthogonal to rank. */
export const ROLE_META: Record<Role, { label: string; rank: number; description: string }> = {
  admin: { label: "Super Admin", rank: 4, description: "Full access — settings, integrations, users and all data" },
  manager: { label: "Manager", rank: 3, description: "All customers, pipeline & analytics; no system config" },
  sales: { label: "Sales", rank: 2, description: "CRM, inbox, pipeline and their own accounts" },
  crm: { label: "CRM", rank: 2, description: "CRM only — contacts, companies, conversations, deals & pipeline; no store analytics or settings" },
  support: { label: "Support", rank: 1, description: "Inbox & customer support; read-only analytics" },
};

export function roleRank(role: string): number {
  return ROLE_META[role as Role]?.rank ?? 0;
}
/** True when `userRole` is at least the `min` level (by rank). */
export function atLeastRole(userRole: string | undefined, min: Role): boolean {
  return roleRank(userRole ?? "") >= ROLE_META[min].rank;
}
export function roleLabel(role: string): string {
  return ROLE_META[role as Role]?.label ?? role;
}

// --- Named role sets for API gates (single source shared with nav) --------------
//
// requireRole(...) / guardRole(...) take an allow-list of roles. Spelling that
// list inline at ~175 call-sites let it drift from nav visibility — the classic
// "sees the menu item, but the action behind it 403s" bug. These named sets are
// the one source of truth. Membership follows rank (admin 4 > manager 3 >
// sales/crm 2 > support 1) EXCEPT that `crm` is commerce-blind: it shares the
// sales rank but is deliberately excluded from store/commerce endpoints (see
// `canSeeCommerce`), so the commerce-facing sets can't be a pure rank slice —
// they name the exclusion explicitly.
const atRank = (min: number): Role[] => ROLES.filter((r) => ROLE_META[r].rank >= min);

export const ROLE_SETS = {
  /** Platform / settings surface — super admin only. */
  adminOnly: ["admin"] as Role[],
  /** Manager and up (rank ≥ 3): analytics config, company-wide / user actions. */
  managerUp: atRank(3),
  /** Any CRM seat (rank ≥ 2, INCLUDING crm): contacts, deals, conversations,
   *  segments — the CRM/marketing domain the crm role's nav already shows. */
  salesUp: atRank(2),
  /** Commerce-facing sales (rank ≥ 2 MINUS the commerce-blind crm role):
   *  endpoints that read store / orders / revenue, which a crm seat must not
   *  reach. A named, intentional exclusion — not an oversight. */
  commerceSalesUp: atRank(2).filter((r) => r !== "crm"),
  /** Front-line support plus the commerce-sales set (crm still excluded, matching
   *  the current inbox/support gates). */
  supportUp: [...atRank(2).filter((r) => r !== "crm"), "support"] as Role[],
} as const;

// --- Per-role section visibility (managed in Super Admin → Roles) ---------------

/** The nav sections an admin can show/hide per role. Items inside a section keep
 * their own `min`/`plugin` gates, so a section toggle can only FURTHER RESTRICT what
 * a role sees, never grant access beyond its rank (no privilege escalation). */
export type NavSection = "crm" | "marketing" | "analytics" | "system";

export const NAV_SECTIONS: { id: NavSection; label: string; description: string }[] = [
  { id: "crm", label: "CRM", description: "Contacts, companies, conversations, deals, pipeline, notes" },
  { id: "marketing", label: "Marketing", description: "Automation, campaigns and segments" },
  { id: "analytics", label: "Store & analytics", description: "Store Pulse, analytics, orders, products, cohorts, playbook" },
  { id: "system", label: "System", description: "Templates, product costs, project settings (also admin/manager-gated)" },
];

export type RoleAccess = Record<Role, Record<NavSection, boolean>>;
export type RoleAccessOverrides = Partial<Record<Role, Partial<Record<NavSection, boolean>>>>;

/** Default section visibility per role. Overrides from Super Admin merge over this. */
export const DEFAULT_ROLE_ACCESS: RoleAccess = {
  admin: { crm: true, marketing: true, analytics: true, system: true },
  manager: { crm: true, marketing: true, analytics: true, system: true },
  sales: { crm: true, marketing: true, analytics: true, system: false },
  crm: { crm: true, marketing: true, analytics: false, system: false },
  support: { crm: true, marketing: false, analytics: true, system: false },
};

/** Whether `role` may see `section`, honouring an optional stored override map.
 * Admin is ALWAYS allowed — this prevents an admin from hiding a section from
 * themselves and losing the way back into Super Admin to undo it. */
export function roleCanSee(role: string | undefined, section: NavSection, access?: RoleAccessOverrides): boolean {
  const r = (role ?? "") as Role;
  if (r === "admin") return true;
  const override = access?.[r]?.[section];
  if (override !== undefined) return override;
  return DEFAULT_ROLE_ACCESS[r]?.[section] ?? true;
}

/** Convenience: may this role see the store/commerce analytics surfaces? */
export function canSeeCommerce(role: string | undefined, access?: RoleAccessOverrides): boolean {
  return roleCanSee(role, "analytics", access);
}

// --- Per-role MCP-server access (managed in Super Admin → Roles) ----------------

/** Per-role override for "may use the MCP server via a personal key". */
export type McpRoleAccess = Partial<Record<Role, boolean>>;

/** Default: MCP (a power-user AI integration) is limited to admins and managers.
 * The workspace-wide MCP API key is separate and always has full access. */
export const DEFAULT_MCP_ACCESS: Record<Role, boolean> = {
  admin: true,
  manager: true,
  sales: false,
  crm: false,
  support: false,
};

/** Whether a personal MCP key belonging to `role` may connect. Admin is ALWAYS
 * allowed (mirrors roleCanSee — an admin can't lock themselves out). */
export function roleCanUseMcp(role: string | undefined, access?: McpRoleAccess): boolean {
  const r = (role ?? "") as Role;
  if (r === "admin") return true;
  const override = access?.[r];
  if (override !== undefined) return override;
  return DEFAULT_MCP_ACCESS[r] ?? false;
}
