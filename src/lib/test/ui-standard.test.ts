import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

/**
 * One standard UI (docs/superpowers/specs/2026-11-29-shadcn-ui-standard-design.md).
 *
 * Every control is the shared component in src/components/ui/. Before this
 * existed, the app had 52 private copies of "a text field" (`fieldCls`,
 * `inputCls`, …), each a slightly different height, and nothing stopped the
 * 53rd. This scan counts the hand-made ones per file and holds each file to a
 * budget that can only go down:
 *
 *   over budget  → a new hand-made control: use the shared component;
 *   under budget → someone converted one: lower the budget
 *                  (`UPDATE_UI_BUDGET=1`), so the gain cannot be spent again.
 *
 * `rawButtons` in ui-standard-budget.json is the permanent part: a <button>
 * that is a click target with its own shape (a table row, a swatch, a tab) is
 * legitimately not a <Button>, and each file that keeps some says why.
 * `pending` is conversion work not yet done; the standard is met when it is
 * empty.
 *
 * It parses with the TypeScript compiler rather than a regex, because JSX
 * attributes hold arrow functions (`=>`) that defeat "find the closing >", and
 * comments must not count.
 */

import {
  KINDS,
  ROOT,
  EXEMPT,
  actualCounts,
  countFile,
  exempt,
  inkFills,
  offStepControls,
  sidebarPageTokens,
  sizelessSelects,
  sourceFiles,
  spillingCells,
  sunkenSegments,
  untintedTitles,
  type Counts,
  type Kind,
} from "./ui-standard-scan";

const BUDGET_FILE = path.join(ROOT, "src", "lib", "test", "ui-standard-budget.json");

interface Budget {
  rawButtons: Record<string, { count: number; why: string }>;
  pending: Record<string, Counts>;
}

function readBudget(): Budget {
  if (!fs.existsSync(BUDGET_FILE)) return { rawButtons: {}, pending: {} };
  return JSON.parse(fs.readFileSync(BUDGET_FILE, "utf8")) as Budget;
}

function allowed(budget: Budget, file: string, kind: Kind): number {
  const pending = budget.pending[file]?.[kind] ?? 0;
  return kind === "button" ? pending + (budget.rawButtons[file]?.count ?? 0) : pending;
}

const ACTUAL = actualCounts();

if (process.env.UPDATE_UI_BUDGET === "1") {
  const budget = readBudget();
  const pending: Record<string, Counts> = {};
  for (const [file, counts] of Object.entries(ACTUAL)) {
    const left: Counts = {};
    for (const kind of KINDS) {
      const n = (counts[kind] ?? 0) - (kind === "button" ? (budget.rawButtons[file]?.count ?? 0) : 0);
      if (n > 0) left[kind] = n;
    }
    if (Object.keys(left).length) pending[file] = left;
  }
  // A raw-button allowance a file no longer uses in full shrinks with it.
  const rawButtons: Budget["rawButtons"] = {};
  for (const [file, entry] of Object.entries(budget.rawButtons)) {
    const used = Math.min(entry.count, ACTUAL[file]?.button ?? 0);
    if (used > 0) rawButtons[file] = { ...entry, count: used };
  }
  fs.writeFileSync(BUDGET_FILE, JSON.stringify({ rawButtons, pending }, null, 2) + "\n");
}

const BUDGET = readBudget();

test("every file is within its budget of hand-made controls", () => {
  const over: string[] = [];
  const under: string[] = [];
  const files = new Set([...Object.keys(ACTUAL), ...Object.keys(BUDGET.pending), ...Object.keys(BUDGET.rawButtons)]);
  for (const file of [...files].sort()) {
    for (const kind of KINDS) {
      const have = ACTUAL[file]?.[kind] ?? 0;
      const may = allowed(BUDGET, file, kind);
      if (have > may) over.push(`${file}: ${have} ${kind} (budget ${may})`);
      if (have < may) under.push(`${file}: ${have} ${kind} (budget ${may})`);
    }
  }
  assert.deepEqual(
    over,
    [],
    "a hand-made control was added — use the shared component from src/components/ui/ (Button, Input, NativeSelect, Textarea, Table, Label, Checkbox, ConfirmDialog, lucide icons)",
  );
  assert.deepEqual(under, [], "controls were converted — lower the budget: UPDATE_UI_BUDGET=1 node --import tsx --test src/lib/test/ui-standard.test.ts");
});

test("nothing is pending: every control is the shared component or a budgeted click target", () => {
  assert.deepEqual(BUDGET.pending, {});
});

test("every raw-button allowance says why", () => {
  const missing = Object.entries(BUDGET.rawButtons)
    .filter(([, e]) => !(e.why ?? "").trim() || !(e.count > 0))
    .map(([file]) => file);
  assert.deepEqual(missing, []);
});

test("every exemption names something that exists", () => {
  const stale = Object.keys(EXEMPT).filter((prefix) => !fs.existsSync(path.join(ROOT, prefix)));
  assert.deepEqual(stale, []);
});

test("the scan sees what it is meant to see", () => {
  const sample = `
    import { RiAddLine } from "@/lib/icons/remix-shim";
    const fieldCls = "h-9 rounded-lg border";
    // <button>commented out</button>
    export function X() {
      if (!window.confirm("Sure?")) return null;
      return (
        <form>
          <label>Name</label>
          <input onChange={(e) => e.target.value} />
          <input type="hidden" name="id" />
          <input type="checkbox" />
          <select><option /></select>
          <textarea />
          <table><tbody /></table>
          <button className="text-12p5 px-2">Go</button>
        </form>
      );
    }
    function Y() { const confirm = (v: string) => v; return confirm("x"); }
  `;
  assert.deepEqual(countFile("sample.tsx", sample), {
    iconImport: 1,
    fieldClass: 1,
    nativeDialog: 1,
    label: 1,
    input: 2,
    select: 1,
    textarea: 1,
    table: 1,
    button: 1,
    textScale: 1,
  });
});

test("a select in a stacked field fills the field, as the bare select it replaced did", () => {
  // NativeSelect's className lands on a w-fit wrapper. A bare <select> in a
  // grid or flex-col cell was stretched by its parent; the wrapper is not, so
  // without a width the select shrinks to its longest option and the settings
  // screens go ragged beside full-width inputs.
  const found = sourceFiles()
    .filter((file) => !exempt(file))
    .flatMap((file) => sizelessSelects(file, fs.readFileSync(path.join(ROOT, file), "utf8")).map((line) => `${file}:${line}`));
  assert.deepEqual(found, [], "give these NativeSelects className=\"w-full\" (or the width they should have)");
});

test("the select check tells a stacked field from a row", () => {
  const sample = `
    function BoolSelect() { return <NativeSelect value="1" />; }
    export function X({ items }: { items: string[] }) {
      return (
        <>
          <div className="grid gap-1.5"><Label>A</Label><NativeSelect /></div>
          <div className="flex flex-col gap-1"><NativeSelect className="mt-1" /></div>
          <Field><NativeSelect /></Field>
          <div className="grid gap-1.5"><NativeSelect className="w-full" /></div>
          <div className="flex items-center gap-2"><NativeSelect /></div>
          <Label>Sort <NativeSelect /></Label>
          <div className="grid">{items.map((i) => <NativeSelect key={i} className="sm:w-40" />)}</div>
        </>
      );
    }
  `;
  assert.deepEqual(sizelessSelects("sample.tsx", sample), [2, 6, 7, 8]);
});

test("a capped block of text in a table cell wraps instead of running over the next cell", () => {
  // TableCell is whitespace-nowrap. A <td> that used to wrap a description
  // under a max-w cap now stops the block at the cap and lets the text run on
  // across the columns beside it (Super Admin → Role access did exactly that).
  const found = sourceFiles()
    .filter((file) => !exempt(file))
    .flatMap((file) => spillingCells(file, fs.readFileSync(path.join(ROOT, file), "utf8")).map((line) => `${file}:${line}`));
  assert.deepEqual(found, [], "give these TableCells whitespace-normal (or truncate the capped text)");
});

test("the cell check tells a spilling cell from one that wraps or truncates", () => {
  const sample = `
    export function X() {
      return (
        <TableRow>
          <TableCell><div className="max-w-xs text-xs">Long words</div></TableCell>
          <TableCell className="whitespace-normal"><div className="max-w-xs">Long words</div></TableCell>
          <TableCell><span className="block max-w-40 truncate">Long words</span></TableCell>
          <TableCell className="max-w-md">Long words</TableCell>
        </TableRow>
      );
    }
  `;
  assert.deepEqual(spillingCells("sample.tsx", sample), [5]);
});

test("primary actions and selected states take the theme's colours, not the text colour", () => {
  // Look A's primary was near-black, so a hand-made `bg-foreground
  // text-background` button looked like every other primary. Look C's is teal,
  // and those buttons stayed black: Plan my day, Open the queue, the sign-in
  // button. Use bg-primary for an action and bg-heading for a selected state.
  const found = sourceFiles()
    .filter((file) => !exempt(file))
    .flatMap((file) => inkFills(file, fs.readFileSync(path.join(ROOT, file), "utf8")).map((line) => `${file}:${line}`));
  assert.deepEqual(found, [], "fill these with bg-primary (an action) or bg-heading (a selected state)");
});

test("the fill check tells an ink-filled control from a tooltip arrow, a tinted wash or a comment", () => {
  const sample = `
    export function X({ on }: { on: boolean }) {
      return (
        <>
          <a className="rounded-lg bg-foreground px-3 text-background hover:bg-foreground/85">Go</a>
          <span className={on ? "border-foreground bg-foreground text-background" : "text-foreground"} />
          <span className="bg-foreground/10 text-foreground" />
          <span className="size-1.5 rounded-full bg-foreground" />
          <a className="bg-primary text-primary-foreground">Go</a>
          {/* bg-foreground text-background was look A's primary */}
          <span
            className={cn(
              "rounded-md px-2",
              on && "bg-foreground/90",
              "text-background",
            )}
          />
          <span className="data-active:bg-foreground data-active:text-background" />
        </>
      );
    }
  `;
  assert.deepEqual(inkFills("sample.tsx", sample), [5, 6, 12, 18]);
});

const scanAll = (scan: (file: string, source: string) => number[], files: string[]) =>
  files.flatMap((file) => scan(file, fs.readFileSync(path.join(ROOT, file), "utf8")).map((line) => `${file}:${line}`));

test("a selected tab or segment is lifted in white, not in the page's grey", () => {
  // Includes src/components/ui: the shared Tabs is the main place this lives.
  assert.deepEqual(scanAll(sunkenSegments, sourceFiles()), [], "draw these selected segments bg-card");
});

test("the segment check tells a lifted chip in the page colour from a white one or a plain wash", () => {
  const sample = `
    export function X({ on }: { on: boolean }) {
      return (
        <>
          <button className={on ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"} />
          <div className="inline-flex data-active:bg-background data-active:text-foreground" />
          <button className={on ? "bg-card shadow-sm" : "text-muted-foreground"} />
          <div className="sticky top-0 bg-background/80 backdrop-blur" />
          <div className="rounded-lg bg-background p-3" />
        </>
      );
    }
  `;
  assert.deepEqual(sunkenSegments("sample.tsx", sample), [5, 6]);
});

test("a sidebar is drawn in the sidebar's colours, not the page's", () => {
  const files = sourceFiles().filter((file) => !exempt(file));
  assert.deepEqual(scanAll(sidebarPageTokens, files), [], "use the sidebar tokens (text-sidebar-foreground/80, bg-sidebar-primary)");
});

test("the sidebar check reads only files that draw a sidebar", () => {
  const sidebar = `
    export function S() {
      return (
        <Sidebar>
          <div className="text-xs text-muted-foreground">Roveki CRM</div>
          <div className="text-xs text-sidebar-foreground/80">Roveki CRM</div>
          <div className="flex size-8 bg-sidebar-primary text-sidebar-primary-foreground" />
        </Sidebar>
      );
    }
  `;
  assert.deepEqual(sidebarPageTokens("sidebar.tsx", sidebar), [5]);
  assert.deepEqual(sidebarPageTokens("page.tsx", `export const P = () => <div className="text-muted-foreground" />;`), []);
});

test("shared controls stand on the standard heights, not look A's", () => {
  const files = sourceFiles().filter((file) => !exempt(file));
  assert.deepEqual(scanAll(offStepControls, files), [], "use the control's size, or h-8.5 / h-9.5");
});

test("the height check tells an off-step control from an on-step one or a plain div", () => {
  const sample = `
    export function X() {
      return (
        <>
          <Input className="h-8 w-full pl-8" />
          <SelectTrigger
            size="sm"
            className={cn("h-9", "w-40")}
          />
          <Input className="h-8.5 w-20" />
          <Button size="icon" className="size-8" />
          <div className="h-8 w-8" />
          <Button size="xs" className="h-7" />
        </>
      );
    }
  `;
  assert.deepEqual(offStepControls("sample.tsx", sample), [5, 6, 11]);
});

test("every page title is in the heading colour", () => {
  // Error, not-found and offline pages are messages, not screens; /p and
  // /unsubscribe are public pages in the store's own brand.
  const files = sourceFiles().filter(
    (file) =>
      file.startsWith("src/app/") &&
      !/\/(?:error|global-error|not-found)\.tsx$/.test(file) &&
      !/^src\/app\/(?:p|unsubscribe|offline)\//.test(file),
  );
  assert.deepEqual(scanAll(untintedTitles, files), [], "give these h1s text-heading");
});

test("the title check skips a screen-reader-only title", () => {
  const sample = `
    export function X() {
      return (
        <>
          <h1 className="font-heading text-3xl font-semibold text-heading">Contacts</h1>
          <h1 className="sr-only">Contacts</h1>
          <h1 className="font-heading text-xl font-semibold">Order #12</h1>
        </>
      );
    }
  `;
  assert.deepEqual(untintedTitles("sample.tsx", sample), [7]);
});
