// → src/components/pwa-chrome.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * PWA mobile chrome (feedback: "upper top elements overlapping" on the installed
 * app). The header used to be `sticky top-0 h-14` with no safe-area handling while
 * the layout opted into an iOS black-translucent status bar + viewport-fit=cover —
 * so on a notched device the header drew UNDER the status bar / dynamic island.
 *
 * These are source-characterization assertions: the safe-area handling is pure
 * CSS/meta and can't be exercised in a DOM unit test, so we pin that the fix is
 * present and can't be silently dropped by a future refactor.
 */

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

test("iOS PWA uses statusBarStyle 'default' (web view sits below the status bar, no overlap)", () => {
  const layout = read("src/app/layout.tsx");
  assert.match(layout, /statusBarStyle:\s*"default"/, "expected statusBarStyle 'default'");
  assert.doesNotMatch(
    layout,
    /statusBarStyle:\s*"black-translucent"/,
    "black-translucent reintroduces the notch overlap",
  );
  assert.match(layout, /viewportFit:\s*"cover"/, "viewport-fit=cover so our safe-area padding governs the notch");
});

test("theme-color adapts to light/dark so the OS bar matches the active theme", () => {
  const layout = read("src/app/layout.tsx");
  assert.match(layout, /prefers-color-scheme:\s*light/, "light theme-color");
  assert.match(layout, /prefers-color-scheme:\s*dark/, "dark theme-color");
});

test("globals.css defines the safe-area utilities from env(safe-area-inset-*)", () => {
  const css = read("src/app/globals.css");
  assert.match(css, /\.app-header-safe\s*\{[^}]*env\(safe-area-inset-top\)/, ".app-header-safe pads the top inset");
  assert.match(css, /\.pt-safe\s*\{[^}]*env\(safe-area-inset-top\)/, ".pt-safe");
  assert.match(css, /\.pb-safe\s*\{[^}]*env\(safe-area-inset-bottom\)/, ".pb-safe");
});

test("the app header carries the safe-area class (and no longer a fixed h-14)", () => {
  const shell = read("src/components/app-shell.tsx");
  const header = shell.match(/<header className="([^"]*)"/);
  assert.ok(header, "app-shell has a <header> with a className");
  assert.match(header[1], /app-header-safe/, "header opts into the safe-area height");
  assert.doesNotMatch(header[1], /\bh-14\b/, "fixed h-14 would eat the safe-area padding");
});

test("the mobile off-canvas sidebar pads clear of the notch / home indicator", () => {
  const sidebar = read("src/components/ui/sidebar.tsx");
  assert.match(sidebar, /pt-safe pb-safe/, "mobile sidebar wrapper carries pt-safe/pb-safe");
});

test("globals.css defines the horizontal safe-area utilities (landscape / rounded corners)", () => {
  const css = read("src/app/globals.css");
  assert.match(css, /\.pl-safe\s*\{[^}]*env\(safe-area-inset-left\)/, ".pl-safe");
  assert.match(css, /\.pr-safe\s*\{[^}]*env\(safe-area-inset-right\)/, ".pr-safe");
});

test("the DESKTOP/iPad sidebar + content clear the home indicator (installed tablet PWA)", () => {
  // iPads (>=768px) get the desktop layout, so the fixed sidebar-inner and the
  // main content inset must carry safe-area padding too — not just the phone sheet.
  const sidebar = read("src/components/ui/sidebar.tsx");
  assert.match(
    sidebar,
    /data-slot="sidebar-inner"[^]*?pt-safe pb-safe pl-safe/,
    "desktop sidebar-inner carries top/bottom/left safe-area",
  );
  const shell = read("src/components/app-shell.tsx");
  assert.match(shell, /<SidebarInset className="pb-safe pr-safe">/, "content inset clears the home indicator + right edge");
});
