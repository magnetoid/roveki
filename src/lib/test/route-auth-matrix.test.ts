import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROLE_SETS, type Role } from "@/lib/roles";

/**
 * Route-auth MATRIX: a committed snapshot of the exact role gate on every
 * (route, method). Where the manifest test proves a guard is *present*, this
 * pins *which* one — so any change to who-can-call-what shows up as a snapshot
 * diff in review, deliberate and visible. This is the safety net for the A4
 * role-gate normalization (ROLE_SETS + the crm-drift fix): the gate expects an
 * empty diff, so the ONLY authz rows that change are the ones a release means
 * to change.
 *
 * Static source scan (no route imports — avoids the next/headers ALS problem).
 * Per-method gate = the first recognized guard inside that handler's body; if a
 * handler has none inline, we fall back to a whole-file scan (shared-helper
 * pattern, e.g. ingest/woo's requireSiteKey), and a file with no guard anywhere
 * is PUBLIC (the manifest test separately proves only declared-public routes
 * reach that state). Gates are normalized to sorted role lists so argument
 * reordering is not a spurious diff.
 *
 * Regenerate after an INTENTIONAL authz change:
 *   UPDATE_AUTH_MATRIX=1 node --import tsx --test src/lib/test/route-auth-matrix.test.ts
 * then review the snapshot diff as part of the change.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const API_DIR = path.resolve(HERE, "../../app/api");
const SNAPSHOT = path.join(HERE, "route-auth-matrix.snapshot.json");

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

/** The first recognized auth gate in a source slice, normalized. */
function gateFor(src: string): string {
  let m: RegExpMatchArray | null;
  if ((m = src.match(/requireRole\(([^)]*)\)/))) return "role:" + roleList(m[1]);
  if ((m = src.match(/guardRole\(([^)]*)\)/))) return "guardRole:" + roleList(m[1]);
  if (/requirePlatformAdmin\(/.test(src)) return "platformAdmin";
  if (/requireUser\(/.test(src)) return "user";
  // getCurrentUser is deliberately NOT a gate. It returns null for an anonymous
  // caller instead of refusing, so it branches rather than denies — /api/push/vapid
  // read it and then served its payload to anyone with CORS wide open, while this
  // snapshot recorded the route as "user". A matrix that records a route as
  // guarded when it isn't is worse than one that omits it: it is the artefact a
  // reviewer consults instead of the route.
  if (/getCurrentUser\(/.test(src)) return "sessionRead(no gate)";
  if (/requireSiteKey|widgetAuthorized/.test(src)) return "siteKey";
  if (/secretsMatch|verifyStripeSignature|verifySuperSignature|authVoiceWebhook|CRON_SECRET/.test(src)) return "webhookSig";
  return "NONE";
}

function roleList(args: string): string {
  // Capture EFFECTIVE membership, not syntax: expand any ...ROLE_SETS.<name>
  // reference to its roles, then add any inline literal roles. So a literal list
  // and its named-set equivalent produce the same value — which is what makes the
  // A4 convergence (literals → named sets) provably a zero-membership-change.
  const roles = new Set<string>();
  for (const m of args.matchAll(/ROLE_SETS\.(\w+)/g)) {
    const set = (ROLE_SETS as Record<string, readonly Role[]>)[m[1]];
    if (set) for (const r of set) roles.add(r);
  }
  for (const m of args.matchAll(/["']([a-z]+)["']/g)) roles.add(m[1]);
  return [...roles].sort().join(",");
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.name === "route.ts") out.push(p);
  }
  return out;
}

function buildMatrix(): Record<string, string> {
  const matrix: Record<string, string> = {};
  for (const abs of walk(API_DIR)) {
    const rel = path.relative(API_DIR, path.dirname(abs)).split(path.sep).join("/");
    const src = fs.readFileSync(abs, "utf8");
    const positions: { meth: string; idx: number }[] = [];
    for (const meth of METHODS) {
      const re = new RegExp(`export\\s+(?:async\\s+)?function\\s+${meth}\\b|export\\s+const\\s+${meth}\\s*=`, "g");
      let mm: RegExpExecArray | null;
      while ((mm = re.exec(src))) positions.push({ meth, idx: mm.index });
    }
    positions.sort((a, b) => a.idx - b.idx);
    for (let i = 0; i < positions.length; i++) {
      const body = src.slice(positions[i].idx, i + 1 < positions.length ? positions[i + 1].idx : src.length);
      let gate = gateFor(body);
      if (gate === "NONE") {
        // No inline guard: a shared helper above the exports may gate it; if the
        // whole file has no guard either, it is public by design.
        const fileGate = gateFor(src);
        gate = fileGate === "NONE" ? "PUBLIC" : fileGate;
      }
      matrix[`${rel}::${positions[i].meth}`] = gate;
    }
  }
  return matrix;
}

test("route-auth matrix matches the committed snapshot", () => {
  const current = buildMatrix();

  if (process.env.UPDATE_AUTH_MATRIX) {
    fs.writeFileSync(SNAPSHOT, JSON.stringify(sortKeys(current), null, 2) + "\n");
    return;
  }

  assert.ok(fs.existsSync(SNAPSHOT), `snapshot missing — generate with UPDATE_AUTH_MATRIX=1`);
  const committed = JSON.parse(fs.readFileSync(SNAPSHOT, "utf8")) as Record<string, string>;

  const added = Object.keys(current).filter((k) => !(k in committed));
  const removed = Object.keys(committed).filter((k) => !(k in current));
  const changed = Object.keys(current).filter((k) => k in committed && current[k] !== committed[k]);

  const detail = [
    ...added.map((k) => `  + ${k} = ${current[k]}`),
    ...removed.map((k) => `  - ${k} (was ${committed[k]})`),
    ...changed.map((k) => `  ~ ${k}: ${committed[k]} → ${current[k]}`),
  ].join("\n");

  assert.deepEqual(
    { added, removed, changed },
    { added: [], removed: [], changed: [] },
    `route-auth matrix drift (regenerate with UPDATE_AUTH_MATRIX=1 once the change is intended):\n${detail}`,
  );
});

function sortKeys(o: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of Object.keys(o).sort()) out[k] = o[k];
  return out;
}
