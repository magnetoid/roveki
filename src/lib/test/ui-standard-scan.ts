import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

/**
 * The scanner behind ui-standard.test.ts: counts the hand-made controls in each
 * .tsx file under src/. Kept apart from the test so it can also be run by hand
 * to see what is left in one area while converting it:
 *
 *   node --import tsx src/lib/test/ui-standard-scan.ts src/components/customers src/app/contacts
 */

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const SRC = path.join(ROOT, "src");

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
export type Kind = (typeof KINDS)[number];
export type Counts = Partial<Record<Kind, number>>;

/** Ungoverned on purpose. Key: a path prefix under src/; value: why. */
export const EXEMPT: Record<string, string> = {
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

export function sourceFiles(): string[] {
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

export const exempt = (file: string) => Object.keys(EXEMPT).some((prefix) => file.startsWith(prefix));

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

export function actualCounts(): Record<string, Counts> {
  const out: Record<string, Counts> = {};
  for (const file of sourceFiles()) {
    if (exempt(file)) continue;
    const counts = countFile(file, fs.readFileSync(path.join(ROOT, file), "utf8"));
    if (Object.keys(counts).length) out[file] = counts;
  }
  return out;
}


const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const prefixes = process.argv.slice(2).map((p) => p.replace(/\/$/, ""));
  const all = actualCounts();
  const totals: Counts = {};
  for (const [file, counts] of Object.entries(all)) {
    if (prefixes.length && !prefixes.some((p) => file === p || file.startsWith(p + "/"))) continue;
    console.log(file, JSON.stringify(counts));
    for (const [k, n] of Object.entries(counts)) totals[k as Kind] = (totals[k as Kind] ?? 0) + (n ?? 0);
  }
  console.log("total", JSON.stringify(totals));
}
