/**
 * @deprecated import location kept as a permanent shim — the page-help registry
 * now lives under ./help/ next to the docs it links into. The `PageHelp` shape
 * and `getPageHelp()` behaviour are unchanged.
 *
 * NOTE for anyone tempted to add entries: `PAGE_HELP` is not just data. Both
 * PageIntro and PageHeader key off it by EXACT route — PageIntro renders the
 * page's <h1>, and PageHeader suppresses its own title when a key exists. Adding
 * a key changes that page's layout. Route coverage belongs in
 * ./help/page-bridge.ts instead, which only getPageHelp() consults.
 */
export * from "./help/page-help";
