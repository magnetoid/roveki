/**
 * Drizzle schema barrel. The schema is split into a package of domain files
 * behind this barrel — shared helpers + FK-hub tables (organizations, projects,
 * users) live in `_core`, then one file per domain. Everything re-exports from
 * here; drizzle-kit points at this file. The legacy `src/db/schema.ts` is a
 * permanent shim that re-exports this barrel, so `@/db/schema` keeps working.
 */
export * from "./_core";
export * from "./auth";
export * from "./woo";
export * from "./medusa";
export * from "./orders";
export * from "./analytics";
export * from "./crm";
export * from "./segments";
export * from "./automation";
export * from "./campaigns";
export * from "./messaging";
export * from "./omnisend";
export * from "./landing";
export * from "./calendar";
export * from "./billing";
export * from "./leads";
export * from "./calls";
export * from "./ops";
export * from "./agent";
