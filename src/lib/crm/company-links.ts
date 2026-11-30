/**
 * Where a company name links to — or `null` when it should be plain text.
 *
 * Company names appear on orders, deals and contact profiles, and each one used
 * to build its own `/companies/<name>` link. Companies is a plugin now (ADR
 * 0014), so those screens — which are core and stay on — must stop linking into
 * it when it is switched off: the page behind the link would only say the
 * plugin is turned off. One helper so every call site answers the same way.
 *
 * Pure on purpose (no settings read): a server page resolves
 * `isPluginEnabled("companies")` once and passes the boolean down, which also
 * lets client components use it.
 */
export function companyHref(name: string | null | undefined, companiesEnabled: boolean): string | null {
  if (!companiesEnabled || !name || !name.trim()) return null;
  // The whole name is ONE encoded piece — names contain "/" ("C/o Simon Henry")
  // and the detail route is a catch-all that decodes and rejoins its segments.
  return `/companies/${encodeURIComponent(name)}`;
}
