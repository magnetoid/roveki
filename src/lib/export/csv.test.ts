import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { toCsv, csvChunks } from "./csv";

describe("toCsv — CSV formula-injection escaping", () => {
  it("quote-prefixes cells beginning with = + - @ so Excel/Sheets won't execute them", () => {
    const csv = toCsv(
      [{ v: '=HYPERLINK("http://evil","x")' }, { v: "+1" }, { v: "-2" }, { v: "@cmd" }, { v: "safe" }],
      [{ header: "v", get: (r) => r.v }],
    );
    // papaparse `escapeFormulae` prefixes a dangerous cell with a single quote.
    assert.match(csv, /'=HYPERLINK/, "= formula neutralized");
    assert.match(csv, /'\+1/, "+ formula neutralized");
    assert.match(csv, /'-2/, "- formula neutralized");
    assert.match(csv, /'@cmd/, "@ formula neutralized");
    assert.ok(csv.includes("safe"), "benign value preserved");
  });

  it("leaves ordinary values untouched", () => {
    const csv = toCsv([{ email: "a@b.com", n: 3 }], [
      { header: "email", get: (r) => r.email },
      { header: "n", get: (r) => r.n },
    ]);
    assert.match(csv, /a@b\.com/);
    assert.ok(!csv.includes("'a@b.com"), "a normal email is not quote-prefixed");
  });

  it("still escapes a formula whose cell contains a newline", () => {
    // papaparse's built-in escapeFormulae regex is /^[=+\-@\t\r].*$/ — `.` stops
    // at \n and `$` can't be reached, so a multi-line formula cell bypassed the
    // escaping entirely (it was quoted for CSV validity, but Excel still
    // evaluates a quoted =formula). The custom first-char regex closes this.
    const csv = toCsv(
      [{ v: '=HYPERLINK("http://evil","x")\nsecond line' }],
      [{ header: "v", get: (r) => r.v }],
    );
    assert.match(csv, /'=HYPERLINK/, "multi-line formula neutralized");
  });

  it("starts with a UTF-8 BOM so Excel decodes accented names correctly", () => {
    const csv = toCsv([{ v: "Renée Café" }], [{ header: "v", get: (r) => r.v }]);
    assert.ok(csv.startsWith("\ufeff"), "BOM present");
    assert.match(csv, /Renée Café/);
  });
});

describe("csvChunks — streaming the same bytes", () => {
  /**
   * The export used to be built as one string: the row objects, a full 2-D array
   * of formatted cells, and the finished file, all in memory at once. Chunking
   * lets a route stream it. The ONLY thing that makes that safe is that the
   * chunks concatenate to exactly what toCsv produced before — so that is what
   * is asserted, over the cases where a naive split would show: a size that
   * straddles the chunk boundary, cells containing the record separator, and an
   * empty export.
   */
  const cols = [
    { header: "a", get: (r: { a: string; b: string }) => r.a },
    { header: "b", get: (r: { a: string; b: string }) => r.b },
  ];
  const join = (rows: { a: string; b: string }[]) => [...csvChunks(rows, cols)].join("");

  it("concatenates to exactly toCsv, across and beyond the chunk boundary", () => {
    // 500 rows per chunk, so these sit either side of one and land on it exactly.
    for (const n of [0, 1, 499, 500, 501, 1001]) {
      const rows = Array.from({ length: n }, (_, i) => ({ a: `a${i}`, b: `b${i}` }));
      assert.equal(join(rows), toCsv(rows, cols), `${n} rows must stream byte-identically`);
    }
  });

  it("a cell containing the record separator cannot split or merge a row", () => {
    // The correctness argument for joining chunks with \r\n is that papaparse
    // quotes any cell containing one. If that ever stopped being true, a value
    // with an embedded newline would forge a new record — so pin it.
    const rows = Array.from({ length: 501 }, (_, i) =>
      i % 100 === 0 ? { a: "line1\r\nline2", b: "x" } : { a: `a${i}`, b: `b${i}` },
    );
    assert.equal(join(rows), toCsv(rows, cols));
    // One record per row, plus the header — the embedded separators sit inside
    // quotes and must not have created extra ones.
    const body = join(rows).replace(/^﻿/, "");
    assert.equal(body.split(/\r\n(?=(?:[^"]*"[^"]*")*[^"]*$)/).length, rows.length + 1);
  });

  it("the header is the first chunk, and formula escaping survives chunking", () => {
    const rows = Array.from({ length: 600 }, () => ({ a: '=HYPERLINK("h","x")', b: "safe" }));
    const chunks = [...csvChunks(rows, cols)];
    assert.ok(chunks[0]!.startsWith("﻿"), "BOM leads the first chunk");
    assert.ok(chunks[0]!.includes("a,b"), "the header is its own chunk");
    assert.equal(chunks.length, 3, "header + 2 body chunks for 600 rows");
    // Escaping is per-cell, so it has to hold in the SECOND body chunk too, not
    // only in the one a spot-check would happen to look at.
    assert.ok(chunks[2]!.includes("'=HYPERLINK"), "later chunks are escaped too");
  });
});
