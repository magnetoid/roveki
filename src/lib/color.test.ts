import { test } from "node:test";
import assert from "node:assert/strict";
import { hexToRgb, readableTextColor } from "./color";

test("hexToRgb parses #rrggbb and #rgb, rejects junk", () => {
  assert.deepEqual(hexToRgb("#2563eb"), { r: 0x25, g: 0x63, b: 0xeb });
  assert.deepEqual(hexToRgb("2563eb"), { r: 0x25, g: 0x63, b: 0xeb });
  assert.deepEqual(hexToRgb("#fff"), { r: 255, g: 255, b: 255 });
  assert.equal(hexToRgb("nope"), null);
  assert.equal(hexToRgb("#12"), null);
});

test("readableTextColor: dark brand → white text, light brand → black text", () => {
  assert.equal(readableTextColor("#2563eb"), "#ffffff", "a mid-dark blue needs white text");
  assert.equal(readableTextColor("#000000"), "#ffffff");
  assert.equal(readableTextColor("#ffffff"), "#000000", "a white brand needs black text (was the washed-out avatar bug)");
  assert.equal(readableTextColor("#ffcc00"), "#000000", "a bright yellow needs black text");
  assert.equal(readableTextColor("#f5f5f5"), "#000000", "a near-white brand needs black text");
});

test("readableTextColor falls back to white for a malformed colour", () => {
  assert.equal(readableTextColor("not-a-color"), "#ffffff");
});
