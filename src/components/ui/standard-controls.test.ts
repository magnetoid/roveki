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
import { SidebarInset } from "./sidebar";
import { Textarea } from "./textarea";

/**
 * The shared controls carry the standard (docs/superpowers/specs/
 * 2026-11-29-shadcn-ui-standard-design.md, look C). These pin the parts a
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
  const heights = { default: "h-9.5", sm: "h-8.5", xs: "h-7", lg: "h-10" } as const;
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
  assert.ok(classOf(renderToStaticMarkup(h(Input)), "input").includes("h-9.5"));
  const select = renderToStaticMarkup(h(NativeSelect, null, h(NativeSelectOption, { value: "a" }, "A")));
  assert.ok(classOf(select, "native-select").includes("h-9.5"));
  const small = renderToStaticMarkup(h(NativeSelect, { size: "sm" }, h(NativeSelectOption, { value: "a" }, "A")));
  assert.match(small, /data-size="sm"/);
});

test("fields are white, so they read on the grey page", () => {
  // Look C sets pages on a soft grey with white cards. A transparent field
  // outside a card would take the page's grey and stop looking like a field.
  assert.ok(classOf(renderToStaticMarkup(h(Input)), "input").includes("bg-card"));
  const select = renderToStaticMarkup(h(NativeSelect, null, h(NativeSelectOption, { value: "a" }, "A")));
  assert.ok(classOf(select, "native-select").includes("bg-card"));
  assert.ok(classOf(renderToStaticMarkup(h(Textarea)), "textarea").includes("bg-card"));
});

test("the rich-text editor is a white field like the inputs beside it", () => {
  // It sits under a white Subject field in the email composer, and beside
  // white inputs in notes, templates and the campaign builder.
  const frames = [...read("rich-text-editor.tsx").matchAll(/"rounded-lg border ([^"]*)"/g)].map((m) => m[1]);
  assert.equal(frames.length, 2, "the placeholder and the editor frame were found");
  for (const f of frames) {
    assert.match(f, /(?:^|\s)bg-card(?=\s|$)/, `frame "${f}" is white`);
    assert.doesNotMatch(f, /(?:^|\s)bg-background(?=\s|$)/);
  }
});

test("a dialog is drawn as on the C board: no border, over a teal-grey backdrop", () => {
  const css = fs.readFileSync(path.join(UI, "../../app/globals.css"), "utf8");
  assert.match(css, /--color-overlay:\s*var\(--overlay\)/);
  for (const block of ["root", "dark"]) {
    const body = css.match(new RegExp(`${block === "root" ? ":root" : "\\.dark"}\\s*\\{([^}]*)\\}`))?.[1] ?? "";
    assert.match(body, /--overlay:/, `${block} has its own backdrop colour`);
  }
  const modal = read("modal.tsx");
  assert.match(modal, /className="fixed inset-0 bg-overlay /, "the backdrop is the overlay colour");
  const panel = modal.match(/"relative z-10 flex[^"]*"/)?.[0] ?? "";
  assert.doesNotMatch(panel, /(?:^|\s)border(?=\s)/, "the light-mode panel has no border");
});

test("the theme is look C: teal on a soft page, a dark-teal sidebar", () => {
  const css = fs.readFileSync(path.join(UI, "../../app/globals.css"), "utf8");
  const root = css.match(/:root\s*\{([^}]*)\}/)?.[1] ?? "";
  const token = (name: string) => root.match(new RegExp(`--${name}:\\s*([^;]+);`))?.[1].trim();
  assert.equal(token("background"), "#f3f7f7");
  assert.equal(token("card"), "#ffffff");
  assert.equal(token("foreground"), "#10201f");
  assert.equal(token("muted-foreground"), "#566867");
  assert.equal(token("primary"), "#0d6e6e");
  assert.equal(token("heading"), "#0f3a3c");
  assert.equal(token("sidebar"), "#0f3a3c");
  assert.equal(token("sidebar-foreground"), "#d5e8e6");
  assert.equal(token("radius"), "0.625rem");
  assert.match(css, /--color-heading:\s*var\(--heading\)/, "bg-heading / text-heading exist");
  assert.match(css, /--text-sm:\s*0\.90625rem;/, "content text is 14.5px");
  const dark = css.match(/\.dark\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(dark, /--heading:/, "dark mode has its own heading colour");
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

test("a wide table scrolls inside its own box, not the whole page", () => {
  // The main column is a flex child beside the sidebar. Without min-w-0 its
  // minimum width is its content's, so a table wider than the window (the
  // contacts list, with every column on) stretches the column past the window
  // edge and the whole page scrolls sideways, header and all, instead of the
  // table scrolling in its own overflow box.
  const html = renderToStaticMarkup(h(SidebarInset));
  assert.ok(classOf(html, "sidebar-inset").includes("min-w-0"));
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
