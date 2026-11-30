import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { Button } from "./button";
import { Checkbox } from "./checkbox";
import { DropdownMenu } from "./dropdown-menu";
import { Field, FieldDescription, FieldLabel } from "./field";
import { Input } from "./input";
import { NativeSelect, NativeSelectOption } from "./native-select";
import { RadioGroup, RadioGroupItem } from "./radio-group";
import { Textarea } from "./textarea";

/**
 * The shared controls carry the standard (docs/superpowers/specs/
 * 2026-11-29-shadcn-ui-standard-design.md, look A). These pin the parts a
 * screen relies on without seeing: the sizes, and that a popup opened inside a
 * dialog is drawn above it.
 */

const UI = path.dirname(fileURLToPath(import.meta.url));
const read = (file: string) => fs.readFileSync(path.join(UI, file), "utf8");
const classOf = (html: string, slot: string) => {
  const tag = html.match(new RegExp(`<[a-z]+[^>]*data-slot="${slot}"[^>]*>`))?.[0] ?? "";
  return tag.match(/class="([^"]*)"/)?.[1].split(/\s+/) ?? [];
};

test("buttons come in the four standard heights", () => {
  const heights = { default: "h-9", sm: "h-8", xs: "h-7", lg: "h-10" } as const;
  for (const [size, height] of Object.entries(heights)) {
    const html = renderToStaticMarkup(h(Button, { size: size as keyof typeof heights }, "Save"));
    assert.ok(classOf(html, "button").includes(height), `${size} button is ${height}`);
  }
});

test("a button does not submit a form unless it says so", () => {
  assert.match(renderToStaticMarkup(h(Button, null, "Go")), /type="button"/);
  assert.match(renderToStaticMarkup(h(Button, { type: "submit" }, "Go")), /type="submit"/);
});

test("text fields and selects share the button's height", () => {
  assert.ok(classOf(renderToStaticMarkup(h(Input)), "input").includes("h-9"));
  const select = renderToStaticMarkup(h(NativeSelect, null, h(NativeSelectOption, { value: "a" }, "A")));
  assert.ok(classOf(select, "native-select").includes("h-9"));
  const small = renderToStaticMarkup(h(NativeSelect, { size: "sm" }, h(NativeSelectOption, { value: "a" }, "A")));
  assert.match(small, /data-size="sm"/);
});

test("the native select draws one chevron, not two", () => {
  // NativeSelect renders its own lucide chevron. The app-wide rule that once
  // gave every bare <select> a background chevron went with the last bare
  // <select>; if it came back it would draw a second one on every NativeSelect.
  const html = renderToStaticMarkup(h(NativeSelect, null, h(NativeSelectOption, { value: "a" }, "A")));
  assert.match(html, /<select[^>]*data-slot="native-select"/);
  assert.match(html, /data-slot="native-select-icon"/);
  const css = fs.readFileSync(path.join(UI, "../../app/globals.css"), "utf8");
  const rules = (css.match(/^[^{}\n]*\bselect\b[^{]*\{/gm) ?? []).map((r) => r.trim());
  assert.deepEqual(rules, [], "globals.css styles bare <select> elements");
});

test("a menu or select opened inside a dialog is drawn above it", () => {
  const modalZ = Number(read("modal.tsx").match(/fixed inset-0 z-\[(\d+)\]/)?.[1]);
  assert.ok(modalZ > 0, "the modal's layer was found");
  for (const file of ["dropdown-menu.tsx", "select.tsx", "popover.tsx"]) {
    const z = Number(read(file).match(/className="isolate z-\[(\d+)\]/)?.[1] ?? 0);
    assert.ok(z > modalZ, `${file} popup layer z-[${z}] must be above the modal's z-[${modalZ}]`);
  }
});

test("bold text in the editor is as heavy as it is once saved", () => {
  // The editor draws ⌘B as <strong class="…">; the saved message renders the
  // same <strong> with its classes stripped, at the browser's `bolder` (700 on
  // body text). The UI's medium/semibold weights are for chrome, not for what a
  // person typed: a medium bold here barely differs from plain text in Inter.
  const bold = read("rich-text-editor.tsx").match(/\btext:\s*\{[^}]*\bbold:\s*"([^"]+)"/)?.[1];
  assert.equal(bold, "font-bold");
});

test("the form controls render with their slots", () => {
  const html = renderToStaticMarkup(
    h(
      Field,
      null,
      h(FieldLabel, { htmlFor: "notes" }, "Notes"),
      h(Textarea, { id: "notes" }),
      h(FieldDescription, null, "Only your team sees these."),
      h(Checkbox, { "aria-label": "Pinned" }),
      h(RadioGroup, { defaultValue: "a" }, h(RadioGroupItem, { value: "a", "aria-label": "A" })),
    ),
  );
  for (const slot of ["field", "field-label", "textarea", "field-description", "checkbox", "radio-group"]) {
    assert.match(html, new RegExp(`data-slot="${slot}"`), `${slot} rendered`);
  }
  assert.equal(typeof DropdownMenu, "function");
});
