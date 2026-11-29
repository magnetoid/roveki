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

import { KINDS, ROOT, EXEMPT, actualCounts, countFile, type Counts, type Kind } from "./ui-standard-scan";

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
