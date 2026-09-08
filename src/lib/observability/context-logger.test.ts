import { test } from "node:test";
import assert from "node:assert/strict";
import {
  runWithRequestContext,
  currentContext,
  currentRequestId,
  enterRequestContext,
  newRequestId,
} from "./context";
import { log } from "./logger";

/**
 * Phase 1 of the observability program: request-scoped context (correlation
 * ids) and the structured leveled logger. Context must survive async hops,
 * merge instead of clobber, and the logger must stamp the ambient requestId
 * on every line and never throw — logging can't break the app it observes.
 */

test("context: survives async boundaries and exposes the requestId", async () => {
  await runWithRequestContext({ requestId: "abc123def456", userId: 7, path: "/api/x" }, async () => {
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(currentRequestId(), "abc123def456");
    assert.equal(currentContext()?.userId, 7);
    assert.equal(currentContext()?.path, "/api/x");
  });
  assert.equal(currentContext(), undefined, "no context bleeds outside the scope");
});

test("context: enterRequestContext merges — first id wins, blanks fill in later", () => {
  runWithRequestContext({ requestId: "first0000000" }, () => {
    const ctx = enterRequestContext({ requestId: "second000000", userId: 42, path: "/p" });
    assert.equal(ctx.requestId, "first0000000", "the established id is kept");
    assert.equal(ctx.userId, 42, "blank userId filled");
    assert.equal(ctx.path, "/p", "blank path filled");
  });
});

test("newRequestId: 12 lowercase hex chars", () => {
  const id = newRequestId();
  assert.match(id, /^[0-9a-f]{12}$/);
  assert.notEqual(newRequestId(), id, "ids are unique");
});

test("logger: JSON lines carry level/tag/msg/fields and the ambient requestId", () => {
  const prevFormat = process.env.LOG_FORMAT;
  const prevLevel = process.env.LOG_LEVEL;
  process.env.LOG_FORMAT = "json";
  process.env.LOG_LEVEL = "debug";
  const lines: string[] = [];
  const orig = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string) => {
    lines.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;
  try {
    runWithRequestContext({ requestId: "rid000000001", userId: 3 }, () => {
      log.info("woo", "sync finished", { pages: 4 });
    });
  } finally {
    process.stdout.write = orig;
    process.env.LOG_FORMAT = prevFormat;
    process.env.LOG_LEVEL = prevLevel;
  }
  assert.equal(lines.length, 1, "one JSON line emitted");
  const row = JSON.parse(lines[0]) as Record<string, unknown>;
  assert.equal(row.level, "info");
  assert.equal(row.tag, "woo");
  assert.equal(row.msg, "sync finished");
  assert.equal(row.pages, 4);
  assert.equal(row.requestId, "rid000000001", "correlation id stamped automatically");
  assert.equal(row.userId, 3);
});

test("logger: below-threshold levels are suppressed", () => {
  const prevFormat = process.env.LOG_FORMAT;
  const prevLevel = process.env.LOG_LEVEL;
  process.env.LOG_FORMAT = "json";
  process.env.LOG_LEVEL = "warn";
  const lines: string[] = [];
  const orig = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string) => {
    lines.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;
  try {
    log.debug("t", "hidden");
    log.info("t", "hidden too");
    log.warn("t", "visible");
  } finally {
    process.stdout.write = orig;
    process.env.LOG_FORMAT = prevFormat;
    process.env.LOG_LEVEL = prevLevel;
  }
  assert.equal(lines.length, 1, "only the warn line passed the threshold");
  assert.equal((JSON.parse(lines[0]) as { msg: string }).msg, "visible");
});

test("logger: circular fields degrade instead of throwing", () => {
  const prevFormat = process.env.LOG_FORMAT;
  process.env.LOG_FORMAT = "json";
  const lines: string[] = [];
  const orig = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string) => {
    lines.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;
  try {
    const circular: Record<string, unknown> = { a: 1 };
    circular.self = circular;
    assert.doesNotThrow(() => log.info("t", "circular", circular));
  } finally {
    process.stdout.write = orig;
    process.env.LOG_FORMAT = prevFormat;
  }
  assert.equal(lines.length, 1, "still emitted a line");
  const row = JSON.parse(lines[0]) as Record<string, unknown>;
  assert.equal(row.a, 1, "serializable fields survive");
  assert.equal(typeof row.self, "string", "circular field degraded to a string");
});
