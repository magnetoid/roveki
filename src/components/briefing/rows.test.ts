import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { MiniTable } from "./rows";

/**
 * MiniTable is the five-row table inside a briefing panel, a third of the page
 * wide. Its cells sit top-aligned because a long product or customer name is
 * meant to wrap onto a second line. The shared TableCell does not wrap, so a
 * cell that does not say otherwise pushes the panel into a sideways scroll.
 */
test("a briefing table wraps a long name inside its panel instead of scrolling sideways", () => {
  const html = renderToStaticMarkup(
    h(MiniTable, {
      columns: [
        { key: "name", label: "Product" },
        { key: "rev", label: "Revenue", align: "right" },
      ],
      rows: [{ key: "a", cells: ["Organic cold-pressed extra virgin olive oil, 500 ml tin", "£1,240"] }],
      empty: "Nothing yet",
    }),
  );
  const cells = [...html.matchAll(/<td[^>]*class="([^"]*)"/g)].map((m) => m[1].split(/\s+/));
  assert.equal(cells.length, 2, "both cells rendered");
  for (const cls of cells) assert.ok(cls.includes("whitespace-normal"), `cell "${cls.join(" ")}" wraps`);
});
