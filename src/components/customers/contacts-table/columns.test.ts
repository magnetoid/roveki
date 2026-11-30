import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement as h, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

import { COLUMNS } from "./columns";
import type { CustomerListRow } from "@/lib/analytics/queries";

/**
 * Look C draws each contact with a round initials avatar beside the name, so a
 * long list can be scanned by face as well as by text. The avatar is decoration
 * (the name beside it is the link and the label), so it is hidden from readers.
 */
test("a contact row shows the person's initials in a round avatar beside the name", () => {
  const name = COLUMNS.find((c) => c.key === "name");
  assert.ok(name, "the name column exists");
  const row = {
    customerKey: "c-1",
    firstName: "Jane",
    lastName: "van Dam",
    email: "jane@example.com",
    source: "woocommerce",
  } as unknown as CustomerListRow;
  // The row's quick-edit and log-call buttons read the router; a stub is enough
  // to render them on the server.
  const router = { push() {}, replace() {}, refresh() {}, prefetch() {}, back() {}, forward() {} };
  const html = renderToStaticMarkup(
    h(AppRouterContext.Provider, { value: router as never }, h(Fragment, null, name.cell(row, "GBP", { maxSpent: 0 }))),
  );
  const avatar = html.match(/<span[^>]*data-slot="contact-avatar"[^>]*>([^<]*)<\/span>/);
  assert.ok(avatar, "an avatar is rendered");
  assert.equal(avatar[1], "JD");
  assert.match(avatar[0], /aria-hidden="true"/);
  assert.match(avatar[0], /rounded-full/);
});

test("a lifecycle badge carries a status dot, as on the C board", () => {
  const lifecycle = COLUMNS.find((c) => c.key === "lifecycle");
  assert.ok(lifecycle, "the lifecycle column exists");
  const row = { customerKey: "c-1", lifecycleStage: "Active" } as unknown as CustomerListRow;
  const html = renderToStaticMarkup(h(Fragment, null, lifecycle.cell(row, "GBP", { maxSpent: 0 })));
  assert.match(html, /data-slot="badge"[^>]*>(?:<span[^>]*rounded-full bg-current[^>]*><\/span>)Active<\/span>/);
});
