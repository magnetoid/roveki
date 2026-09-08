// → src/app/api/track/embed/brand-domain.test.ts (gap #19)
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * #19: the storefront tracking + popup snippet computed its runtime BASE from the
 * REQUEST host, so tracking/identify/popup calls only reached the white-label
 * ("brand/asset") domain by coincidence. It must now prefer the configured
 * white-label domain (Settings → Domain) so those calls stay on the brand host
 * regardless of which origin served the snippet.
 */

before(installTestDb);
after(teardownTestDb);
beforeEach(resetTestDb);

test("track/embed points the snippet BASE at the white-label domain when set", async () => {
  const { setWhiteLabelDomain } = await import("@/lib/settings");
  const { GET } = await import("@/app/api/track/embed/route");
  await setWhiteLabelDomain("https://assets.brand.example");

  const res = await GET(new Request("https://app-host.internal/api/track/embed"));
  const body = await res.text();

  assert.ok(body.includes("var BASE = 'https://assets.brand.example'"), "BASE is the white-label domain");
  assert.ok(!body.includes("app-host.internal"), "the request host does not leak into BASE");
});

test("track/embed falls back to the request origin when no white-label domain is set", async () => {
  const { setWhiteLabelDomain } = await import("@/lib/settings");
  const { GET } = await import("@/app/api/track/embed/route");
  await setWhiteLabelDomain(""); // clear + bust the settings cache from the prior test
  const res = await GET(new Request("https://app-host.internal/api/track/embed"));
  const body = await res.text();
  assert.ok(!body.includes("assets.brand.example"), "no stale white-label host");
  assert.ok(body.includes("var BASE = 'https://app-host.internal'"), "falls back to the request origin");
});
