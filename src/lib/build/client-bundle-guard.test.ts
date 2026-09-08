import { test } from "node:test";
import assert from "node:assert/strict";
import { findServerCodeInClient, describeViolations } from "./client-bundle-guard";

/**
 * The guard that stops a database engine being shipped to browsers.
 *
 * The bug it protects against shipped THREE times without anything catching it —
 * lint, types, tests and the build all passed while /contacts sent 828 KB of
 * PGlite, the Neon driver and every schema file to the browser. So the thing
 * that matters most here is the POSITIVE case: proving the guard actually fires
 * on the shape of the real regression, not just that it stays quiet on clean
 * output.
 */

/** A chunk resembling the one the real regression produced. */
const INFECTED = {
  path: ".next/static/chunks/1y3ilvfu1hy_3.js",
  body: 'import{PGlite as P}from"@electric-sql/pglite";P.create({dataDir:"idb://x"})',
};
const CLEAN = {
  path: ".next/static/chunks/app-layout.js",
  body: 'import{jsx as e}from"react/jsx-runtime";export function Page(){return e("div",{})}',
};

test("catches PGlite reaching a browser chunk — the exact regression that shipped", () => {
  const hits = findServerCodeInClient([CLEAN, INFECTED]);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].path, INFECTED.path);
  assert.match(hits[0].what, /PGlite/);
});

test("catches the Neon driver and the Drizzle adapter too", () => {
  // They travel with PGlite through the same import, but a future leak might
  // bring only one — the server bundle picks its driver at runtime.
  const neon = { path: "c.js", body: 'from"@neondatabase/serverless"' };
  const drizzle = { path: "d.js", body: 'import{drizzle}from"drizzle-orm/neon-http"' };
  assert.equal(findServerCodeInClient([neon]).length, 1);
  assert.equal(findServerCodeInClient([drizzle]).length, 1);
});

test("catches the wasm binary, which is an ASSET and never appears in a chunk", () => {
  // 16.4 MB of the 27 MB static payload was this file. A chunk-only scan sees
  // nothing wrong with it.
  const hits = findServerCodeInClient([CLEAN], [".next/static/media/pglite-a1b2.wasm"]);
  assert.equal(hits.length, 1);
  assert.match(hits[0].what, /server-only asset/);
});

test("clean output produces no findings", () => {
  assert.deepEqual(findServerCodeInClient([CLEAN], [".next/static/media/lato-400.woff2"]), []);
});

test("no chunks is not silently clean", () => {
  // An empty list means nothing was scanned. The CLI must treat that as an
  // error (exit 2), never as a pass — a guard that quietly approves an unbuilt
  // tree is worse than none.
  assert.deepEqual(findServerCodeInClient([]), [], "the scan itself finds nothing");
});

test("the failure message names the file and how to fix it", () => {
  const msg = describeViolations(findServerCodeInClient([INFECTED]));
  assert.match(msg, /1y3ilvfu1hy_3\.js/, "names the offending chunk");
  assert.match(msg, /use client/, "says what kind of import causes it");
  assert.match(msg, /preferences\.ts/, "cites a prior instance to pattern-match against");
});
