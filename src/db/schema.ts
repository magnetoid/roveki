/**
 * @deprecated import location kept as a permanent shim — the Drizzle schema is
 * now a package under ./schema/ (shared helpers + the FK-hub tables in `_core`,
 * one file per domain, all behind a barrel). Nothing else changes: every table,
 * column, index, constraint and inferred type is re-exported unchanged, so
 * `@/db/schema` keeps resolving exactly as before. drizzle-kit now points at
 * ./src/db/schema/index.ts. This split is a pure re-organization (ADR-style
 * shim, mirrors the changelog package). Add new tables to the relevant domain
 * file under schema/, not here.
 */
export * from "./schema/index";
