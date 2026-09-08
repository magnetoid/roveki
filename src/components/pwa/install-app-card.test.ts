// → src/components/pwa/install-app-card.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The install-app card is browser-only (beforeinstallprompt / display-mode), so
 * there's no jsdom to exercise it here — pin the load-bearing wiring in source so
 * a refactor can't silently drop the install flow (matches pwa-chrome.test.ts).
 */

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

test("install card captures and re-triggers the native install prompt", () => {
  const src = read("src/components/pwa/install-app-card.tsx");
  assert.match(src, /addEventListener\("beforeinstallprompt"/, "listens for the install prompt");
  assert.match(src, /e\.preventDefault\(\)/, "stashes the event instead of letting the browser show it");
  assert.match(src, /addEventListener\("appinstalled"/, "reacts to a completed install");
  assert.match(src, /deferred\.prompt\(\)/, "its button re-triggers the stashed prompt");
  assert.match(src, /display-mode: standalone/, "detects the already-installed state");
});

test("My Account renders the install card", () => {
  const page = read("src/app/settings/account/page.tsx");
  assert.match(page, /<InstallAppCard\s*\/>/, "account page mounts the install card");
});
