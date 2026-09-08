import {
  pgTable,
  integer,
  text,
  jsonb,
  serial,
  index,
  uniqueIndex,
  primaryKey,
} from "drizzle-orm/pg-core";
import { orgScope, ts, users, organizations } from "./_core";

/** Single-use, time-boxed password-reset tokens. Only the SHA-256 of the token
 * is stored (the raw token lives only in the emailed link), so a DB read can't
 * mint a working reset link. Global/auth-scoped like `users` (no org/project). */
export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: serial().primaryKey(),
    userId: integer()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text().notNull(), // sha256(rawToken) hex
    expiresAt: ts().notNull(),
    usedAt: ts(), // stamped when consumed — enforces single use
    requestedIp: text(),
    createdAt: ts().defaultNow(),
  },
  (t) => [
    uniqueIndex("password_reset_token_hash_uq").on(t.tokenHash),
    index("password_reset_user_idx").on(t.userId),
  ],
);

/** Org membership: which users belong to which organization and their org role.
 * A user can belong to multiple orgs (global users, per-org role). */
export const orgMembers = pgTable(
  "org_members",
  {
    userId: integer()
      .notNull()
      .references(() => users.id),
    orgId: text()
      .notNull()
      .references(() => organizations.id),
    role: text().notNull().default("member"), // owner | admin | manager | sales | support
    createdAt: ts().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.orgId] }),
    index("org_members_org_idx").on(t.orgId),
  ],
);

/** Append-only audit trail: who did what, when (§19). userId null = system. */
export const auditLog = pgTable(
  "audit_log",
  {
    ...orgScope(),
    id: serial().primaryKey(),
    userId: integer(),
    action: text().notNull(), // e.g. "auth.login", "user.create", "customer.assign"
    entity: text(), // e.g. "user", "customer", "note"
    entityId: text(),
    detail: jsonb(),
    ip: text(),
    createdAt: ts().defaultNow(),
  },
  (t) => [
    index("audit_log_created_idx").on(t.createdAt),
    index("audit_log_user_idx").on(t.userId),
    // "Everything ever recorded about this one contact" — the consent record's
    // history comes from here, because a lifted opt-out deletes its tag row and
    // leaves the audit entry as the only trace. Unindexed it is a full scan of a
    // table that only ever grows.
    index("audit_log_entity_idx").on(t.entity, t.entityId),
  ],
);

export type OrgMember = typeof orgMembers.$inferSelect;
export type AuditLogRow = typeof auditLog.$inferSelect;
