import { test } from "node:test";
import assert from "node:assert/strict";
import { decideFinalStatus, processClaimed, type CampaignEngineDeps, type SendPatch } from "./engine";

/** Recording fake of the engine's IO boundary. */
function makeDeps(over: Partial<CampaignEngineDeps> = {}) {
  const patches = new Map<number, SendPatch>();
  const deps: CampaignEngineDeps = {
    now: () => new Date("2026-07-05T12:00:00Z"),
    canContact: async () => ({ ok: true }),
    resolveRecipient: async () => "to@example.com",
    renderContent: async () => ({ subject: "S", body: "B" }),
    send: async () => ({ ok: true, messageId: 1 }),
    updateSend: async (id, patch) => {
      patches.set(id, patch);
    },
    sleep: async () => {},
    ...over,
  };
  return { deps, patches };
}

const rows = [
  { id: 1, customerKey: "a@x.com" },
  { id: 2, customerKey: "b@x.com" },
  { id: 3, customerKey: "c@x.com" },
];

test("happy path: every recipient sent, rows patched with sentAt + toAddr", async () => {
  const { deps, patches } = makeDeps();
  const counts = await processClaimed("email", rows, deps);
  assert.deepEqual(counts, { sent: 3, failed: 0, skipped: 0 });
  for (const r of rows) {
    const p = patches.get(r.id)!;
    assert.equal(p.status, "sent");
    assert.equal(p.toAddr, "to@example.com");
    assert.ok(p.sentAt);
  }
});

test("consent gate skips with the reported reason and never sends", async () => {
  let sends = 0;
  const { deps, patches } = makeDeps({
    canContact: async (key) => (key === "b@x.com" ? { ok: false, reason: "unsubscribed" } : { ok: true }),
    send: async () => {
      sends++;
      return { ok: true };
    },
  });
  const counts = await processClaimed("email", rows, deps);
  assert.deepEqual(counts, { sent: 2, failed: 0, skipped: 1 });
  assert.equal(sends, 2);
  assert.equal(patches.get(2)!.status, "skipped");
  assert.equal(patches.get(2)!.skipReason, "unsubscribed");
});

test("missing recipient skips as no_recipient without calling send", async () => {
  let sends = 0;
  const { deps, patches } = makeDeps({
    resolveRecipient: async (key) => (key === "c@x.com" ? null : "+447700900000"),
    send: async () => {
      sends++;
      return { ok: true };
    },
  });
  const counts = await processClaimed("sms", rows, deps);
  assert.deepEqual(counts, { sent: 2, failed: 0, skipped: 1 });
  assert.equal(sends, 2);
  assert.equal(patches.get(3)!.skipReason, "no_recipient");
});

test("provider failure marks the row failed with the error, others still send", async () => {
  const { deps, patches } = makeDeps({
    send: async (to, _s, _b, ctx) => (ctx.customerKey === "a@x.com" ? { ok: false, error: "bounced" } : { ok: true, messageId: 7 }),
  });
  const counts = await processClaimed("email", rows, deps);
  assert.deepEqual(counts, { sent: 2, failed: 1, skipped: 0 });
  assert.equal(patches.get(1)!.status, "failed");
  assert.equal(patches.get(1)!.error, "bounced");
  assert.equal(patches.get(2)!.messageId, 7);
});

test("send receives the ctx that keys engagement tracking (sendId + customerKey)", async () => {
  const seen: Array<{ sendId: number; customerKey: string }> = [];
  const { deps } = makeDeps({
    send: async (_to, _s, _b, ctx) => {
      seen.push(ctx);
      return { ok: true };
    },
  });
  await processClaimed("email", rows, deps);
  assert.deepEqual(
    seen,
    rows.map((r) => ({ customerKey: r.customerKey, sendId: r.id })),
  );
});

test("pacing sleep runs only for provider calls, not skips", async () => {
  let sleeps = 0;
  const { deps } = makeDeps({
    canContact: async (key) => ({ ok: key !== "a@x.com" }),
    resolveRecipient: async (key) => (key === "b@x.com" ? null : "to@example.com"),
    sleep: async () => {
      sleeps++;
    },
  });
  await processClaimed("email", rows, deps); // a: consent-skip, b: no recipient, c: sent
  assert.equal(sleeps, 1);
});

test("shouldContinue=false mid-batch stops further sends (cancel gate)", async () => {
  let sends = 0;
  // Allow the first row, then behave as if the campaign was canceled.
  let calls = 0;
  const { deps, patches } = makeDeps({
    shouldContinue: async () => {
      calls++;
      return calls <= 1; // true for row 1, false thereafter
    },
    send: async () => {
      sends++;
      return { ok: true, messageId: 1 };
    },
  });
  const counts = await processClaimed("email", rows, deps);
  assert.equal(sends, 1); // only the first row went out
  assert.equal(counts.sent, 1);
  assert.equal(patches.has(2), false); // rows 2 & 3 left untouched (cancel owns them)
  assert.equal(patches.has(3), false);
});

test("decideFinalStatus matrix — consent-skips alone never demote", () => {
  assert.equal(decideFinalStatus({ sent: 10, failed: 0 }), "sent");
  assert.equal(decideFinalStatus({ sent: 10, failed: 2 }), "partial");
  assert.equal(decideFinalStatus({ sent: 0, failed: 5 }), "failed");
  // everything skipped (consent / no recipient) → still a clean completion
  assert.equal(decideFinalStatus({ sent: 0, failed: 0 }), "sent");
});
