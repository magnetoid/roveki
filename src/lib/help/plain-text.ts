/**
 * Flattening an article to plain prose.
 *
 * Two consumers: search (so the body is matchable) and an AI agent (so it answers
 * from the real text rather than from a title it can pattern-match). ADR 0016 —
 * the model narrates content we computed; it does not invent it. Handing it the
 * actual article is what makes that true for product questions.
 *
 * Embeds contribute a short description rather than their expansion: resolving
 * them here would drag playbook.ts and metric-help.ts into every search call for
 * a marginal gain in recall, and the article's own prose already frames them.
 */
import type { HelpBlock } from "./types";

const EMBED_TEXT: Record<string, string> = {
  concepts: "Explanations of every metric and segment, and why each one matters.",
  "targeting-ways": "The ways to reach an account.",
  plays: "Ready-to-run campaign plays.",
  "automation-recipes": "Automation recipes you can build in the engine.",
  channels: "A guide to each channel.",
  "account-types": "How to grow each type of account.",
  tips: "Operating tips that keep sends safe and on-target.",
  workflow: "The end-to-end operating loop.",
  glossary: "Plain-language definitions of the metrics shown across the app.",
};

/** Strip the inline markdown dialect so a model or a search index sees words. */
export function stripInline(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // [label](href) -> label
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1");
}

export function blockToText(b: HelpBlock): string {
  switch (b.t) {
    case "p":
      return stripInline(b.text);
    case "h":
      return stripInline(b.text);
    case "bullets":
      return b.items.map(stripInline).join(" ");
    case "steps":
      return b.items.map((s) => [s.do, s.then].filter(Boolean).map((x) => stripInline(x as string)).join(" ")).join(" ");
    case "callout":
      return `${stripInline(b.title)} ${stripInline(b.text)}`;
    case "table":
      // Cells carry inline markdown too — the VAT comparison table is mostly
      // bolded terms, and skipping them here leaked `**` straight into what the
      // model reads.
      return [
        b.head.map(stripInline).join(" "),
        ...b.rows.map((r) => r.map(stripInline).join(" ")),
        b.caption ? stripInline(b.caption) : "",
      ]
        .join(" ")
        .trim();
    case "defs":
      return b.items.map((d) => `${d.term} ${stripInline(d.text)}`).join(" ");
    case "route":
      return [b.label, b.sub].filter(Boolean).join(" ");
    case "embed":
      return EMBED_TEXT[b.source.id] ?? "";
    default: {
      const _exhaustive: never = b;
      return _exhaustive;
    }
  }
}

export function articleToPlainText(body: HelpBlock[], cap?: number): string {
  const text = body.map(blockToText).filter(Boolean).join("\n\n");
  if (cap === undefined || text.length <= cap) return text;
  // Cut on a word boundary so an excerpt never ends mid-word.
  return `${text.slice(0, text.lastIndexOf(" ", cap))}…`;
}
