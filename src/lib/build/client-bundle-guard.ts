/**
 * Guard: server-only code must never reach the browser.
 *
 * Three times a client component imported a module that ALSO opened a database
 * connection, and quietly shipped PGlite — an embedded Postgres compiled to
 * WebAssembly — plus the Neon driver, Drizzle and every schema file to the
 * browser. Each cost several hundred KB on the busiest routes and ~16 MB of wasm
 * in the deployed assets, and each was invisible: lint passed, types passed,
 * tests passed, the build succeeded. The only symptom was a page that took
 * forever to load.
 *
 * Every module-graph approach had a catch. The `server-only` package works by
 * package export conditions, so plain Node (the test runner) resolves it to a
 * module that throws; running tests with `--conditions react-server` fixes that
 * but then breaks every legitimate server module importing `redirect` from
 * `next/navigation`, because React's react-server build has no `createContext`.
 *
 * So this inspects the ARTIFACT instead — the chunks Next actually emitted. That
 * is a stronger claim than any import rule: it doesn't care how the code got
 * there, only whether it shipped.
 */

/** Markers that must never appear in a browser chunk, and why they matter. */
export const FORBIDDEN_IN_CLIENT = [
  { needle: "@electric-sql/pglite", what: "PGlite (an embedded Postgres compiled to WebAssembly)" },
  { needle: "pglite.wasm", what: "the PGlite WebAssembly binary" },
  { needle: "@neondatabase/serverless", what: "the Neon database driver" },
  { needle: "drizzle-orm/neon-http", what: "the Drizzle Neon adapter" },
  { needle: "ioredis", what: "the ioredis client (Node sockets — cannot run in a browser)" },
] as const;

export interface ChunkFile {
  /** Path, for the operator to act on. */
  path: string;
  /** Chunk contents. */
  body: string;
}

export interface BundleViolation {
  path: string;
  what: string;
}

/**
 * Scan emitted client files for server-only markers.
 *
 * Pure so it can be tested without a build: the CLI reads the filesystem, this
 * decides. `assetPaths` covers non-JS output (the wasm binary lands in
 * static/media, not in a chunk, so a marker-only scan would miss it).
 */
export function findServerCodeInClient(chunks: ChunkFile[], assetPaths: string[] = []): BundleViolation[] {
  const hits: BundleViolation[] = [];
  for (const chunk of chunks) {
    for (const { needle, what } of FORBIDDEN_IN_CLIENT) {
      if (chunk.body.includes(needle)) hits.push({ path: chunk.path, what });
    }
  }
  for (const path of assetPaths) {
    if (path.endsWith(".wasm") || path.includes("pglite")) {
      hits.push({ path, what: "a server-only asset served to browsers" });
    }
  }
  return hits;
}

/** Operator-facing report for a failed scan. */
export function describeViolations(hits: BundleViolation[]): string {
  return (
    `Server-only code is being shipped to the browser:\n\n` +
    hits.map((h) => `  ${h.path} contains ${h.what}`).join("\n") +
    `\n\nA "use client" component is importing a module that also reaches the database.\n` +
    `Trace imports from the client components on the affected route and move the shared\n` +
    `piece (usually a constant or a type) into a module that imports nothing.\n` +
    `Prior instances: analytics/queries.ts, crm/preferences.ts, calendar/calendar.ts.\n`
  );
}
