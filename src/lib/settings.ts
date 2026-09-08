/**
 * @deprecated import location kept as a permanent shim — settings is now a
 * package under ./settings/ (a `core` module that solely owns the settings DB
 * row + cache, plus per-domain accessor modules, all behind a barrel). Nothing
 * else changes: every function, constant, interface and type is re-exported
 * unchanged, so `@/lib/settings` keeps resolving exactly as before. This split
 * is a pure re-organization (mirrors the changelog + schema package shims). Add
 * new accessors to the relevant domain file under settings/, not here.
 */
export * from "./settings/index";
