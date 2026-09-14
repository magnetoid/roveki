import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * A SWITCH THE SERVER IGNORES IS NOT A SWITCH.
 *
 * "Ask my store for delivery prices" hides a button in the quote editor — and
 * if that were all it did, the endpoint behind it would still be reachable by
 * anyone who knew the URL, and the admin who turned it off would have been told
 * something untrue. So the route refuses the call as well, and this file holds
 * both halves together.
 *
 * The default is the other unusual thing here and is deliberate. Every other
 * outbound switch in this app is OFF until an admin says otherwise
 * (`wpWriteEnabled`, the Omnisend push) because those CHANGE someone else's
 * system. This one only asks a question, and it has been on since it shipped —
 * so absence means ON, and an upgrade must not silently remove a working
 * feature from a shop that never opted into anything.
 */

let settings: typeof import("@/lib/settings");

before(async () => {
  await installTestDb();
  settings = await import("@/lib/settings");
});
after(teardownTestDb);
beforeEach(resetTestDb);

test("ABSENT MEANS ON — an upgrade doesn't take the feature away", async () => {
  // No shop has this key set today. If absence read as OFF, every install would
  // lose the store's delivery pricing the moment this shipped, with nothing
  // saying why.
  assert.equal(await settings.isStoreShippingQuotesEnabled(), true);
});

test("off is off, and on again is on", async () => {
  await settings.setStoreShippingQuotesEnabled(false);
  assert.equal(await settings.isStoreShippingQuotesEnabled(), false);
  await settings.setStoreShippingQuotesEnabled(true);
  assert.equal(await settings.isStoreShippingQuotesEnabled(), true);
});

test("turning it off leaves the written delivery rules untouched", async () => {
  // They are separate features and separate fields in the same settings blob.
  // A shallow merge that clobbered its neighbour would take the policy with it
  // — which is exactly the settings-blob bug this codebase has hit before.
  await settings.setShippingPolicy("Free over £200. Islands £13.90.");
  await settings.setStoreShippingQuotesEnabled(false);
  assert.match(await settings.getShippingPolicy(), /Free over £200/);
  assert.equal(await settings.isStoreShippingQuotesEnabled(), false);
});

test("THE SERVER ENFORCES IT — hiding the button is not the switch", () => {
  // The half that cannot be tested by calling the accessor: that the route
  // actually consults it before asking the store to rate delivery.
  const src = readFileSync(join(process.cwd(), "src/app/api/orders/price/route.ts"), "utf8");
  assert.match(src, /isStoreShippingQuotesEnabled/, "the price route must check the setting");
  assert.match(src, /shipping_quotes_disabled/, "…and say why it refused, not just fail");

  // ANCHORED AT `if (`, and this matters more than it looks. The first version
  // of this assertion searched for the condition anywhere in the guard, so
  // `if (false && wantsRates && !(await isStoreShippingQuotesEnabled()))`
  // sailed straight past it — the check was disabled and the test stayed green.
  // Found by breaking the route on purpose, which is the only way to find it.
  const guard = src.slice(src.indexOf("const wantsRates"), src.indexOf("const price ="));
  assert.match(
    guard,
    /if \(wantsRates && !\(await isStoreShippingQuotesEnabled\(\)\)\) \{/,
    "the guard must be exactly this — anything prefixed to the condition can disable it",
  );

  // And it gates DELIVERY RATING only. Pricing the goods is a different
  // question; killing it with this toggle would be a second, silent change.
  assert.match(src, /rateShipping: wantsRates/, "the same decision drives the call");
});

test("the editor is TOLD, rather than finding out by being clicked", () => {
  // A control that appears, is pressed, and only then admits it is switched off
  // is worse than one that was never rendered. Both draft pages resolve the
  // setting server-side and pass it down.
  for (const page of ["src/app/orders/drafts/new/page.tsx", "src/app/orders/drafts/[id]/page.tsx"]) {
    const src = readFileSync(join(process.cwd(), page), "utf8");
    assert.match(src, /isStoreShippingQuotesEnabled/, `${page} must resolve the setting`);
    assert.match(src, /storeQuotes/, `${page} must pass it down`);
  }
  // The editor is a package (ADR 0025); the switch lives in the card that draws
  // the button, not in the shim that re-exports the editor.
  const card = readFileSync(join(process.cwd(), "src/app/orders/drafts/draft-editor/delivery-card.tsx"), "utf8");
  assert.match(card, /storeQuotes \? \(/, "the button is rendered conditionally");
});
