import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Backup restore self-test: restorability is proven, never assumed. The pure
 * audit (auditArchive) checks a parsed archive against its run manifest —
 * missing tables, count mismatches, rows that fail type revival — and the
 * wired runBackupSelfTest walks the real restore read path, records its result
 * for the Backups panel, and fails safe (recorded + admin-alerted, never a
 * throw) when there's nothing to verify or Drive is unreachable.
 */

let core: typeof import("./core");
let settings: typeof import("@/lib/settings");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  core = await import("./core");
  settings = await import("@/lib/settings");
});
after(teardownTestDb);
beforeEach(resetTestDb);

const archive = (tables: Record<string, Record<string, unknown>[]>): import("./core").Archive => ({
  version: 1,
  type: "full",
  createdAt: new Date().toISOString(),
  appCommit: null,
  tables,
});

test("auditArchive: clean archive matching its manifest has no problems", () => {
  const a = archive({ notes: [{ id: 1, body: "x", createdAt: new Date().toISOString() }], tasks: [] });
  assert.deepEqual(core.auditArchive(a, { notes: 1, tasks: 0 }), []);
});

test("auditArchive: an incremental that OMITS its zero-row tables audits clean", () => {
  // Real incrementals drop zero-row tables from archive.tables entirely (the key
  // is absent, not []) yet still record them at count 0 in the manifest. Such a
  // table is fully restorable, so it must not be flagged "missing from archive" —
  // otherwise every incremental self-test false-alarms the admins.
  const incremental = archive({ messages: [{ id: 1, body: "x" }] }); // notes/tasks absent
  assert.deepEqual(
    core.auditArchive(incremental, { messages: 1, notes: 0, tasks: 0 }),
    [],
    "omitted zero-row tables are satisfied by the manifest's 0 count",
  );
  // …but an absent table the manifest promises rows for is still a real gap.
  const lossy = core.auditArchive(incremental, { messages: 1, notes: 2 });
  assert.ok(lossy.some((p) => p.table === "notes" && /missing from archive/.test(p.problem)), "non-empty promise still caught");
});

test("auditArchive: missing table and count mismatch are both reported", () => {
  const a = archive({ notes: [{ id: 1, body: "x" }] });
  const problems = core.auditArchive(a, { notes: 3, tasks: 2 });
  assert.equal(problems.length, 2);
  assert.ok(problems.some((p) => p.table === "notes" && /1 ≠ manifest 3/.test(p.problem)), "count mismatch caught");
  assert.ok(problems.some((p) => p.table === "tasks" && /missing from archive/.test(p.problem)), "missing table caught");
});

test("auditArchive: an unparseable timestamp in the sampled row is reported", () => {
  // notes.createdAt is a timestamp column — reviveRow converts silently, so the
  // audit must catch garbage that would otherwise fail an INSERT mid-restore.
  const bad = core.auditArchive(archive({ notes: [{ id: 1, body: "x", createdAt: "not-a-date" }] }), { notes: 1 });
  assert.ok(
    bad.some((p) => p.table === "notes" && /unparseable timestamp/.test(p.problem)),
    `expected a timestamp problem, got: ${JSON.stringify(bad)}`,
  );
  const alsoBad = core.auditArchive(archive({ notes: [{ id: 1, body: "x", createdAt: { bogus: true } }] }), { notes: 1 });
  assert.ok(alsoBad.some((p) => /unparseable timestamp/.test(p.problem)), "non-string date value caught too");
});

test("runBackupSelfTest with no successful backup: fails safe, records the result", async () => {
  const res = await core.runBackupSelfTest();
  assert.equal(res.ok, false);
  assert.match(res.error ?? "", /no successful backup/);

  const stored = (await settings.readStored()).backupSelfTest;
  assert.ok(stored, "result recorded for the Backups panel");
  assert.equal(stored?.ok, false);
});

test("runBackupSelfTest with an unreachable archive: fails safe with the error recorded", async () => {
  await db.insert(schema.backupRuns).values({
    type: "full",
    status: "done",
    driveFileId: "file-does-not-exist",
    filename: "backup.json.gz",
    manifest: { notes: 0 },
  });
  // Drive isn't configured in tests → loadArchive throws a BackupError; the
  // self-test must swallow it into a recorded failure, not propagate.
  const res = await core.runBackupSelfTest();
  assert.equal(res.ok, false);
  assert.ok(res.error, "the failure reason is captured");
  assert.equal((await settings.readStored()).backupSelfTest?.ok, false);
});

test("runDueSelfTest honours the weekly cadence", async () => {
  await settings.mergeCredentials({
    backupSelfTest: { ok: true, at: new Date().toISOString(), runsChecked: 1, tables: 1, rows: 1, problems: [] },
  });
  assert.equal(await core.runDueSelfTest(), null, "fresh result → skipped");

  await settings.mergeCredentials({
    backupSelfTest: { ok: true, at: new Date(Date.now() - 8 * 86_400_000).toISOString(), runsChecked: 1, tables: 1, rows: 1, problems: [] },
  });
  const res = await core.runDueSelfTest();
  assert.ok(res, "stale result → runs again");
});
