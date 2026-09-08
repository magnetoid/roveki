/**
 * @deprecated import location kept as a permanent shim — the changelog is now a
 * package under ./changelog/ (types + per-minor entry files + barrel). New
 * releases append to changelog/entries-0.5.ts (ADR 0018). Nothing else changes.
 */
export { CHANGELOG, buildVersion } from "./changelog/index";
export type { ChangelogEntry } from "./changelog/index";
