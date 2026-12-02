import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

let settings: typeof import("@/lib/settings");

before(async () => {
  await installTestDb();
  settings = await import("@/lib/settings");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  await settings.mergeCredentials({});
});

async function withStoreOff<T>(fn: () => Promise<T>): Promise<T> {
  await settings.setPluginEnabled("store", false);
  try {
    return await fn();
  } finally {
    await settings.setPluginEnabled("store", true);
  }
}

test("with the store off, the Store Pulse page redirects to My Day", async () => {
  const { default: OverviewPage } = await import("@/app/page");
  await withStoreOff(async () => {
    await assert.rejects(
      () => OverviewPage({ searchParams: Promise.resolve({}) }),
      (err: unknown) => {
        const digest = String((err as { digest?: unknown }).digest ?? "");
        assert.match(digest, /^NEXT_REDIRECT;[a-z]+;\/dashboard;/);
        return true;
      },
    );
  });
});

test("with the store off, a store API handler answers 403; with it on the switch does not refuse", async () => {
  const { GET } = await import("@/app/api/orders/drafts/route");
  const req = () => new Request("http://localhost/api/orders/drafts");
  const off = await withStoreOff(() => GET(req()));
  assert.equal(off.status, 403);
  // Store on: the handler gets past the switch to its own sign-in check (no session here, so it
  // answers with that refusal — anything but the store switch's 403).
  const on = await GET(req());
  assert.notEqual(on.status, 403, "the store switch is not what answers while the store is on");
});

test("the Delivery tab and page go with the store", () => {
  const tabs = fs.readFileSync("src/components/settings/settings-tabs.tsx", "utf8");
  assert.match(tabs, /href: "\/settings\/delivery", label: "Delivery", plugin: "store"/);
  const page = fs.readFileSync("src/app/settings/delivery/page.tsx", "utf8");
  assert.match(page, /!\(await isStoreOn\(\)\)\) return <PluginDisabled/);
});

test("the Export page drops the store downloads and describes Contacts neutrally while off", () => {
  const src = fs.readFileSync("src/app/settings/export/page.tsx", "utf8");
  assert.match(src, /storeOn \? \(\s*<>[\s\S]*Reorder cadence[\s\S]*Products[\s\S]*<\/>\s*\) : null/);
  assert.match(src, /storeOn\s*\? "Every contact with lifecycle, RFM/);
});
