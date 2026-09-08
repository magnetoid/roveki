/**
 * The in-app guides — barrel.
 *
 * Mirrors src/lib/changelog/index.ts: types, content files, and one place that
 * assembles them. Import from here rather than reaching into a content file, so
 * the article files stay free to be reorganised.
 */
export type { HelpArticle, HelpSection, HelpBlock, HelpGate, HelpStep, SectionId, StaticEmbed, CalloutTone, PluginRef } from "./types";
export { PLUGIN_LABELS } from "./types";
export { HELP_SECTIONS } from "./sections";
export {
  allArticles,
  articleForRoute,
  getArticle,
  getArticleByHref,
  getSection,
  helpHref,
  neighbours,
  relatedTo,
  type HelpHit,
} from "./registry";
export { searchHelp, type HelpSearchHit } from "./search";
export { gateLabel, gateTone } from "./gates";
export { tocFor, TOC_MIN, type TocEntry } from "./toc";
export { articleToPlainText, stripInline } from "./plain-text";
export { decodeSlug, isCleanSlug } from "./slug";
