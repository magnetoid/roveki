import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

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

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const SRC = path.join(ROOT, "src");
const BUDGET_FILE = path.join(ROOT, "src", "lib", "test", "ui-standard-budget.json");

export const KINDS = [
  "button",
  "input",
  "select",
  "textarea",
  "table",
  "label",
  "nativeDialog",
  "iconImport",
  "textScale",
  "fieldClass",
] as const;
type Kind = (typeof KINDS)[number];
type Counts = Partial<Record<Kind, number>>;

interface Budget {
  rawButtons: Record<string, { count: number; why: string }>;
  pending: Record<string, Counts>;
}

/** Ungoverned on purpose. Key: a path prefix under src/; value: why. */
const EXEMPT: Record<string, string> = {
  "src/components/ui/": "the shared components themselves are where the raw elements live",
  "src/components/tremor/": "the chart kit draws its own grids and legends; charts are out of scope",
  "src/app/p/": "published landing pages are the customer's brand, rendered for visitors",
};

/** Inputs whose native control has no shared equivalent. */
const NATIVE_INPUT_TYPES = new Set(["hidden", "file", "range", "color"]);

/** The private text scale the standard replaced with Tailwind's. */
const TEXT_SCALE = /\btext-(?:9|10|10p5|11|11p5|12p5|13|13p5|14p5|15|16p5|19|21|23|26|30)\b/g;
const ICON_MODULES = /^(?:@fortawesome\/|@remixicon\/react$|@\/lib\/icons\/remix-shim$)/;
const FIELD_CLASS = /(?:field|input|select|textarea)\w*(?:Cls|Class|Classes|ClassName)$/i;
const NATIVE_DIALOGS = new Set(["confirm", "alert", "prompt"]);

function sourceFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (fs.statSync(full).isDirectory()) walk(full);
      else if (entry.endsWith(".tsx")) out.push(path.relative(ROOT, full).split(path.sep).join("/"));
    }
  };
  walk(SRC);
  return out.sort();
}

const exempt = (file: string) => Object.keys(EXEMPT).some((prefix) => file.startsWith(prefix));

/** Names the file itself declares, so a local `confirm()` is not the browser's. */
function declaredNames(sf: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  const visit = (node: ts.Node) => {
    if (
      (ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isParameter(node)) &&
      node.name &&
      ts.isIdentifier(node.name)
    ) {
      names.add(node.name.text);
    }
    if (ts.isBindingElement(node) && ts.isIdentifier(node.name)) names.add(node.name.text);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return names;
}

function attrText(attrs: ts.JsxAttributes, name: string): string | undefined {
  for (const a of attrs.properties) {
    if (ts.isJsxAttribute(a) && a.name.getText() === name && a.initializer && ts.isStringLiteral(a.initializer)) {
      return a.initializer.text;
    }
  }
  return undefined;
}

export function countFile(file: string, source: string): Counts {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const counts: Counts = {};
  const bump = (k: Kind, n = 1) => {
    if (n > 0) counts[k] = (counts[k] ?? 0) + n;
  };
  const declared = declaredNames(sf);

  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText();
      if (tag === "button" || tag === "select" || tag === "textarea" || tag === "table" || tag === "label") bump(tag);
      if (tag === "input" && !NATIVE_INPUT_TYPES.has(attrText(node.attributes, "type") ?? "text")) bump("input");
    }
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && ICON_MODULES.test(node.moduleSpecifier.text)) {
      bump("iconImport");
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isIdentifier(callee) && NATIVE_DIALOGS.has(callee.text) && !declared.has(callee.text)) bump("nativeDialog");
      if (
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === "window" &&
        NATIVE_DIALOGS.has(callee.name.text)
      ) {
        bump("nativeDialog");
      }
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && FIELD_CLASS.test(node.name.text)) bump("fieldClass");
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      bump("textScale", (node.text.match(TEXT_SCALE) ?? []).length);
    }
    if (ts.isJsxText(node)) {
      // Text content is not a class list; skip.
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return counts;
}

function actualCounts(): Record<string, Counts> {
  const out: Record<string, Counts> = {};
  for (const file of sourceFiles()) {
    if (exempt(file)) continue;
    const counts = countFile(file, fs.readFileSync(path.join(ROOT, file), "utf8"));
    if (Object.keys(counts).length) out[file] = counts;
  }
  return out;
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
