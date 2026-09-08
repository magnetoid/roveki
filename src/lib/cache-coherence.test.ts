// → src/lib/cache-coherence.test.ts (audit C6/C7, v0.5.125)
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, teardownTestDb } from "@/lib/test/db";
import { cached } from "@/lib/cache";

/**
 * REGRESSIONS:
 *  - C7: cached() returned the loader's LIVE object on a miss (real Date
 *    instances) but JSON.parse output on a hit (ISO strings) — consumers saw a
 *    different shape on first load than on every warm load, a heisenbug that
 *    only appeared once the cache warmed. Both paths must now round-trip.
 *  - C6: company:insights was busted only by Woo sync / recompute; CRM writes
 *    (notes, tasks, deals, complaints…) left it stale for the whole TTL. The
 *    audit() seam — which every CRM mutation already passes through — now busts
 *    the `company` namespace for feed entities.
 */

let audit: typeof import("@/lib/audit");

/** Run fn with cache test-bypass DISABLED so the real memory backend engages. */
async function inProdCacheMode<T>(fn: () => Promise<T>): Promise<T> {
  const savedCtx = process.env.NODE_TEST_CONTEXT;
  const savedEnv = process.env.NODE_ENV;
  delete process.env.NODE_TEST_CONTEXT;
  Object.assign(process.env, { NODE_ENV: "production" });
  try {
    return await fn();
  } finally {
    if (savedCtx !== undefined) process.env.NODE_TEST_CONTEXT = savedCtx;
    Object.assign(process.env, { NODE_ENV: savedEnv });
  }
}

before(async () => {
  await installTestDb();
  audit = await import("@/lib/audit");
});
after(teardownTestDb);

test("C7: a cache MISS returns the same JSON shape as a hit (dates are strings)", async () => {
  await inProdCacheMode(async () => {
    let calls = 0;
    const loader = async () => {
      calls += 1;
      return { at: new Date("2026-01-01T00:00:00Z"), n: calls };
    };
    const miss = await cached("c7:shape", 60, loader);
    const hit = await cached("c7:shape", 60, loader);
    assert.equal(calls, 1, "second call served from cache");
    assert.equal(typeof (miss as { at: unknown }).at, "string", "miss must not leak a live Date");
    assert.deepEqual(hit, miss, "hit and miss byte-identical");
  });
});

test("C7: the test-mode passthrough round-trips too (prod-faithful shapes in tests)", async () => {
  const value = await cached("c7:testmode", 60, async () => ({ at: new Date("2026-01-01T00:00:00Z") }));
  assert.equal(typeof value.at, "string");
});

test("C6: a CRM mutation (audit entity) busts company caches; unrelated entities don't", async () => {
  await inProdCacheMode(async () => {
    let loads = 0;
    const loader = async () => {
      loads += 1;
      return { loads };
    };
    await cached("company:insights:acme", 300, loader);
    await cached("company:insights:acme", 300, loader);
    assert.equal(loads, 1, "warm cache serves the repeat");

    await audit.audit({ action: "note.create", entity: "note", entityId: 1 });
    const afterNote = await cached("company:insights:acme", 300, loader);
    assert.equal((afterNote as { loads: number }).loads, 2, "note write dropped the company cache");

    await audit.audit({ action: "settings.update", entity: "settings" });
    const afterSettings = await cached("company:insights:acme", 300, loader);
    assert.equal((afterSettings as { loads: number }).loads, 2, "settings write must NOT bust company");
  });
});
