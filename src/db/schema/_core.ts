import {
  pgTable,
  integer,
  text,
  numeric,
  timestamp,
  jsonb,
  boolean,
  serial,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/**
 * Columns are written in camelCase and mapped to snake_case columns via the
 * `casing: "snake_case"` option (set on both the drizzle client and drizzle-kit).
 * Money is stored as numeric(14,4); Drizzle returns it as a string.
 */
export const money = () => numeric({ precision: 14, scale: 4 });
export const days = () => numeric({ precision: 10, scale: 2 });
export const ts = () => timestamp({ withTimezone: true });

/* ------------------------------------------------------------------ */
/* Multi-tenant foundation (ADR 0013)                                  */
/*                                                                     */
/* Organizations (tenants) own projects (connected stores). Tenant     */
/* tables carry org_id / project_id defaulting to the legacy 'default' */
/* org+project, so existing single-tenant code keeps inserting rows    */
/* unchanged (Phase 1 = additive, zero behaviour change). Phase 2      */
/* threads explicit scope and drops the defaults; Phase 3 adds RLS.    */
/* Migration 0028 inserts the default org+project before the FKs are   */
/* validated.                                                          */
/* ------------------------------------------------------------------ */

/** Legacy tenant every pre-multi-tenant row is backfilled into. */
export const DEFAULT_ORG_ID = "default";
export const DEFAULT_PROJECT_ID = "default";

export const organizations = pgTable(
  "organizations",
  {
    id: text().primaryKey(), // app-generated (crypto.randomUUID); 'default' = legacy tenant
    name: text().notNull(),
    slug: text().notNull(),
    createdAt: ts().defaultNow(),
    updatedAt: ts().defaultNow(),
  },
  (t) => [uniqueIndex("organizations_slug_uq").on(t.slug)],
);

export const projects = pgTable(
  "projects",
  {
    id: text().primaryKey(),
    orgId: text()
      .notNull()
      .references(() => organizations.id),
    name: text().notNull(),
    slug: text().notNull(),
    storeUrl: text(), // connected store domain (per-project creds land in Phase 5)
    createdAt: ts().defaultNow(),
    updatedAt: ts().defaultNow(),
  },
  (t) => [
    index("projects_org_idx").on(t.orgId),
    uniqueIndex("projects_org_slug_uq").on(t.orgId, t.slug),
  ],
);

/**
 * VESTIGIAL — do not spread into new tables.
 *
 * These columns are the only surviving piece of the multi-tenant pivot, which
 * was superseded on 2026-08-01: the app is single-tenant by decision (see the
 * charter in AGENTS.md and docs/plans/multi-tenant-foundation.md). Every row in
 * all 73 tables that carry them is `'default'`, nothing filters on them, and the
 * RLS that was supposed to enforce isolation was never built.
 *
 * That last point is why they are dangerous rather than merely useless: they
 * look like tenancy without providing any. A second organization or project row
 * would not partition anything — it would silently merge two customers' data.
 * They survive only because dropping 146 columns and rewriting every composite
 * unique index that uses them as an upsert conflict target, against a live
 * database, buys nothing while the values never vary.
 *
 * Each call returns fresh column builders (drizzle requires a distinct builder
 * instance per table).
 */
export const orgScope = () => ({
  orgId: text()
    .notNull()
    .default(DEFAULT_ORG_ID)
    .references(() => organizations.id),
});
export const projectScope = () => ({
  orgId: text()
    .notNull()
    .default(DEFAULT_ORG_ID)
    .references(() => organizations.id),
  projectId: text()
    .notNull()
    .default(DEFAULT_PROJECT_ID)
    .references(() => projects.id),
});

/** Staff accounts. Roles: admin | sales | support. Passwords are scrypt-hashed.
 * `isPlatformAdmin` is vestigial: it was to mark the super-admin who provisions
 * orgs/projects under the superseded multi-tenant pivot. It is written on admin
 * creation and read by nothing. Authorization comes from `role` (see roles.ts) —
 * do not start gating on this flag. Same for org_members. */
export const users = pgTable(
  "users",
  {
    id: serial().primaryKey(),
    email: text().notNull(),
    emailNormalized: text().notNull(), // lowercased/trimmed — used for login + uniqueness
    passwordHash: text().notNull(), // scrypt: "<saltHex>:<hashHex>"
    name: text(),
    role: text().notNull().default("sales"),
    isPlatformAdmin: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    preferences: jsonb(), // per-user settings (digest opt-in, default channel, …)
    signatureHtml: text(), // personal email signature (rich, appended to HTML emails)
    signatureText: text(), // plain-text signature (appended to plain-text emails)
    mcpKey: text(), // personal MCP bearer token ("mcp_…"); null = no MCP access
    mcpKeyLastUsedAt: ts(), // stamped (throttled) on each authenticated MCP call — "is my client connected?"
    // Bumped to invalidate every outstanding session cookie for this user
    // (deactivate, role change, password change, "log out everywhere"). The
    // signed cookie carries this number; getCurrentUser rejects a stale one.
    sessionVersion: integer().notNull().default(0),
    // Two-factor auth (TOTP). Secret is AES-GCM encrypted at rest (lib/crypto);
    // mfaEnabled flips true only after the first code is verified; recovery codes
    // are stored as sha256 hashes (single-use, consumed on login).
    mfaSecret: text(),
    mfaEnabled: boolean().notNull().default(false),
    mfaRecoveryCodes: jsonb().$type<string[]>(),
    lastLoginAt: ts(),
    createdAt: ts().defaultNow(),
    updatedAt: ts().defaultNow(),
  },
  (t) => [
    uniqueIndex("users_email_norm_uq").on(t.emailNormalized),
    // NULLs are distinct in Postgres unique indexes, so key-less users are fine.
    uniqueIndex("users_mcp_key_uq").on(t.mcpKey),
  ],
);

export type Organization = typeof organizations.$inferSelect;
export type Project = typeof projects.$inferSelect;
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
