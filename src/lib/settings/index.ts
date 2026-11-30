/**
 * Settings barrel. The settings module is split into a package behind this
 * barrel — `core` is the ONLY file that touches the settings DB row or the
 * per-instance in-memory copy (getCredentials / readStored / mergeCredentials /
 * saveCredentials / setPluginEnabled); every other module is a pure domain
 * accessor that reads/writes through those core primitives. The legacy
 * `src/lib/settings.ts` is a permanent shim that re-exports this barrel, so
 * `@/lib/settings` keeps resolving exactly as before. This split is a pure
 * re-organization (mirrors the changelog + schema packages) — zero behaviour
 * change. Add new accessors to the relevant domain file, not to the shim.
 */
export * from "./core";
export * from "./credentials";
export * from "./integrations";
export * from "./ai";
export * from "./security";
export * from "./branding";
export * from "./behavior";
export * from "./plugins";
export * from "./newsletters";
