// → src/lib/backup/code-skip.test.ts (audit #20)
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectSourceFiles } from "@/lib/backup/code";

/**
 * REGRESSION (#20): a code backup silently dropped files over the size budget (or
 * unreadable ones) — runCodeBackup destructured only `files`, discarding the skip
 * count, so a "done" backup could be missing source with no surface. collectSourceFiles
 * now returns the dropped paths + reason so the truncation is visible.
 */

test("collectSourceFiles reports oversized files as skipped, not silently dropped", () => {
  const root = mkdtempSync(join(tmpdir(), "roveki-codebak-"));
  try {
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src", "ok.ts"), "export const ok = 1;\n");
    // > MAX_FILE_BYTES (8 MB) → must be skipped with reason "cap".
    writeFileSync(join(root, "src", "huge.ts"), Buffer.alloc(9 * 1024 * 1024, 0x20));

    const res = collectSourceFiles(root);

    assert.ok(res.files.some((f) => f.path === "src/ok.ts"), "the normal file is included");
    assert.ok(!res.files.some((f) => f.path === "src/huge.ts"), "the oversized file is NOT in the archive");
    const dropped = res.skippedPaths.find((s) => s.path === "src/huge.ts");
    assert.ok(dropped, "the dropped file is surfaced in skippedPaths");
    assert.equal(dropped.reason, "cap", "with the size-cap reason");
    assert.equal(res.skipped, res.skippedPaths.length, "skipped count matches the surfaced list");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
