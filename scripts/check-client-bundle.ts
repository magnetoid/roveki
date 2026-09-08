/**
 * CLI for the client-bundle guard — run after `next build`.
 *
 * Reads what Next emitted and fails if any browser chunk carries server-only
 * code. The decision logic lives in src/lib/build/client-bundle-guard.ts so it
 * can be tested without a build; this file only does filesystem work.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { findServerCodeInClient, describeViolations } from "@/lib/build/client-bundle-guard";

const CHUNK_DIR = join(process.cwd(), ".next", "static", "chunks");
const MEDIA_DIR = join(process.cwd(), ".next", "static", "media");

function walk(dir: string): string[] {
  let out: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out = out.concat(walk(p));
    else out.push(p);
  }
  return out;
}

const rel = (p: string) => p.replace(process.cwd() + "/", "");
const jsFiles = walk(CHUNK_DIR).filter((f) => f.endsWith(".js"));

if (jsFiles.length === 0) {
  console.error("[bundle-guard] No client chunks found — run `next build` first.");
  process.exit(2);
}

const chunks = jsFiles.map((path) => ({ path: rel(path), body: readFileSync(path, "utf8") }));
const assets = walk(MEDIA_DIR).map(rel);
const hits = findServerCodeInClient(chunks, assets);

if (hits.length) {
  console.error(`\n[bundle-guard] ${describeViolations(hits)}`);
  process.exit(1);
}

console.log(`[bundle-guard] OK — ${chunks.length} client chunks, no server-only code.`);
