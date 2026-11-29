/**
 * The guides, shaped for an AI agent.
 *
 * An agent's tools read CRM data, so without these "how do I run a campaign?"
 * gets a guess or a refusal. Grounding it in the real articles follows the same
 * rule as every other AI surface here (ADR 0016): narrate content we computed,
 * never invent it.
 *
 * Nothing in the app calls this today — the built-in assistant that did was
 * removed. It is kept, with its tests, for the MCP surface an outside agent
 * connects through.
 *
 * The important export is `readGuide`. It returns an error object rather than
 * throwing or guessing, which is what turns a hallucinated link into a visible
 * correction inside the tool loop instead of a 404 for whoever she sent it to.
 */
import { allArticles, getArticleByHref } from "./registry";
import { searchHelp } from "./search";
import { articleToPlainText } from "./plain-text";
import { gateLabel } from "./gates";
import type { PluginRef } from "./types";

export interface AgentGuideHit {
  title: string;
  href: string;
  section: string;
  summary: string;
  /** "Manager and above", "Needs the Campaigns plugin" — repeated to the user so
   *  they aren't sent to a screen they can't open. */
  requirements: string[];
  /** False when a required plugin is switched off in THIS workspace. */
  available: boolean;
  excerpt: string;
}

function requirementsOf(gates: { kind: string }[] | undefined): string[] {
  return (gates ?? []).map((g) => gateLabel(g as Parameters<typeof gateLabel>[0]));
}

function availableIn(gates: { kind: string; id?: string }[] | undefined, enabledPlugins: string[]): boolean {
  return (gates ?? []).every((g) => g.kind !== "plugin" || enabledPlugins.includes(g.id as PluginRef));
}

/** Search the guides and return enough prose to answer from. */
export function findGuides(query: string, limit: number, enabledPlugins: string[]): AgentGuideHit[] {
  return searchHelp(query, Math.min(Math.max(limit, 1), 8)).flatMap((hit) => {
    const found = getArticleByHref(hit.href);
    if (!found) return [];
    return [
      {
        title: found.article.title,
        href: found.href,
        section: found.section.title,
        summary: found.article.summary,
        requirements: requirementsOf(found.article.gates),
        available: availableIn(found.article.gates, enabledPlugins),
        // Enough to answer a simple question outright; get_doc exists for the rest.
        excerpt: articleToPlainText(found.article.body, 700),
      },
    ];
  });
}

export type ReadGuideResult =
  | { error: string; known: string[] }
  | { title: string; href: string; section: string; requirements: string[]; text: string };

/**
 * Read one guide in full, BY HREF ONLY.
 *
 * An unknown href returns an error naming what is actually available, so a
 * guessed link produces an immediate correction she can act on within the same
 * turn — rather than a plausible-looking dead link in her answer.
 */
export function readGuide(href: string): ReadGuideResult {
  const found = getArticleByHref(href);
  if (!found) {
    return {
      error: "No guide exists at that address. Call search_docs and use an href from its results verbatim — never construct one.",
      known: allArticles()
        .slice(0, 12)
        .map((a) => a.href),
    };
  }
  return {
    title: found.article.title,
    href: found.href,
    section: found.section.title,
    requirements: requirementsOf(found.article.gates),
    text: articleToPlainText(found.article.body),
  };
}
