import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { acquireScrollLock, releaseScrollLock } from "./modal";

/**
 * A Modal holds the page still while it is open. It is not the only thing that
 * does: a Base UI menu, select or popover locks the page too, by writing inline
 * overflow styles on <body> and undoing them a tick after it closes. Clicking a
 * menu item that opens a dialog ("Send feedback" in the user menu, the
 * automation builder's More menu) runs both locks at once. A lock that snapshots
 * <body>'s inline style then snapshots the menu's "hidden", and puts it back
 * when the dialog closes — and the page never scrolls again until a reload.
 */

const UI = path.dirname(fileURLToPath(import.meta.url));

function fakePage() {
  const attrs = new Map<string, string>();
  const page = {
    documentElement: {
      setAttribute: (name: string, value: string) => void attrs.set(name, value),
      removeAttribute: (name: string) => void attrs.delete(name),
      hasAttribute: (name: string) => attrs.has(name),
    },
    body: { style: { overflow: "" } },
  };
  (globalThis as { document?: unknown }).document = page;
  return page;
}

const heldByModal = (page: ReturnType<typeof fakePage>) => page.documentElement.hasAttribute("data-modal-open");

test("a dialog opened from a menu leaves the page scrollable once both have closed", () => {
  const page = fakePage();
  page.body.style.overflow = "hidden"; // the open menu's lock
  acquireScrollLock(); // the item's click opens a dialog
  page.body.style.overflow = ""; // the menu lets go a tick later
  releaseScrollLock(); // the dialog closes
  assert.equal(page.body.style.overflow, "", "the dialog put back a style the menu had already removed");
  assert.equal(heldByModal(page), false);
});

test("the page stays still while any dialog is open, nested ones included", () => {
  const page = fakePage();
  acquireScrollLock();
  assert.equal(heldByModal(page), true, "one dialog open");
  acquireScrollLock(); // a confirm opened over it
  releaseScrollLock();
  assert.equal(heldByModal(page), true, "the dialog underneath is still open");
  releaseScrollLock();
  assert.equal(heldByModal(page), false, "every dialog closed");
});

test("the dialog's hold on the page is a stylesheet rule, not an inline style", () => {
  const css = fs.readFileSync(path.join(UI, "../../app/globals.css"), "utf8");
  assert.match(css, /html\[data-modal-open\]\s*\{[^}]*overflow:\s*hidden/);
});
