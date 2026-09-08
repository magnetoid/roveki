/**
 * Lead Finder enrichment — turn a business hit into contactable data.
 * Three sources, all best-effort and independently failable:
 *   1. Website scan (free): fetch the homepage + a /contact page, extract
 *      emails and social links.
 *   2. Hunter.io Domain Search (optional key): known business emails for the
 *      domain, with confidence + person. https://hunter.io/api-documentation/v2
 *   3. Companies House (optional key, free): UK registry match by name.
 *      https://developer.company-information.service.gov.uk/
 */
import { getLeadFinderConfig } from "@/lib/settings";
import { assertPublicHost } from "@/lib/net/host-guard";
import { demoEnrich } from "@/lib/leadfinder/demo";
import type { CompaniesHouseMatch, ProspectEmail, ProspectEnrichment } from "@/lib/leadfinder/types";

const FETCH_TIMEOUT_MS = 10_000;
const MAX_HTML_BYTES = 600_000;
const UA = "Mozilla/5.0 (compatible; DermaCRM-LeadFinder/1.0)";

/** hostname without www., or null when the URL is unparseable. */
export function domainFromWebsite(website: string | null | undefined): string | null {
  if (!website) return null;
  try {
    const host = new URL(website).hostname.replace(/^www\./i, "").toLowerCase();
    return host.includes(".") ? host : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Website scan                                                        */
/* ------------------------------------------------------------------ */

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
// Assets and tracker noise that match the email regex but aren't inboxes.
const JUNK_LOCAL = /\.(png|jpe?g|gif|svg|webp|css|js)$/i;
const JUNK_DOMAIN = /(^|\.)(example\.(com|org|net)|sentry\.io|sentry-cdn\.com|wixpress\.com)$/i;

// A prospect's `website` is attacker-influenced (stored unvalidated by the save route,
// or a legitimate public host that 30x-redirects inward), so this is an SSRF surface.
// Refuse private/internal targets via the same guard IMAP/SMTP use, and follow redirects
// MANUALLY so a public host can't bounce us onto 169.254.169.254 / localhost / an
// internal service. Any private hop makes assertPublicHost throw → best-effort null.
const MAX_REDIRECTS = 4;

async function fetchHtml(url: string): Promise<string | null> {
  try {
    let current = url;
    let res: Response | null = null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const parsed = new URL(current);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
      await assertPublicHost(parsed.hostname); // throws on a private/internal target
      res = await fetch(current, {
        headers: { "User-Agent": UA, Accept: "text/html" },
        redirect: "manual",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (res.status < 300 || res.status >= 400) break; // not a redirect → final response
      const loc = res.headers.get("location");
      if (!loc) return null;
      current = new URL(loc, current).toString(); // re-guarded on the next iteration
    }
    if (!res || !res.ok) return null; // exhausted redirects or non-2xx
    const type = res.headers.get("content-type") ?? "";
    if (!type.includes("text/html") && !type.includes("text/plain")) return null;
    const text = await res.text();
    return text.slice(0, MAX_HTML_BYTES);
  } catch {
    return null;
  }
}

export function extractEmails(html: string): string[] {
  const found = new Set<string>();
  for (const m of html.match(EMAIL_RE) ?? []) {
    const email = m.toLowerCase();
    const host = email.split("@")[1] ?? "";
    if (!JUNK_LOCAL.test(email) && !JUNK_DOMAIN.test(host) && email.length <= 254) found.add(email);
  }
  return [...found].slice(0, 10);
}

function extractSocials(html: string): ProspectEnrichment["socials"] {
  const grab = (re: RegExp) => html.match(re)?.[0] ?? undefined;
  const socials = {
    facebook: grab(/https?:\/\/(?:www\.)?facebook\.com\/[A-Za-z0-9_.-]+/i),
    instagram: grab(/https?:\/\/(?:www\.)?instagram\.com\/[A-Za-z0-9_.-]+/i),
    linkedin: grab(/https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/(?:company|in)\/[A-Za-z0-9_.-]+/i),
    twitter: grab(/https?:\/\/(?:www\.)?(?:twitter|x)\.com\/[A-Za-z0-9_]+/i),
  };
  return Object.values(socials).some(Boolean) ? socials : undefined;
}

/** Find a same-site contact-ish page linked from the homepage. */
function findContactPath(html: string, base: URL): string | null {
  const m = html.match(/href=["']([^"']*contact[^"']*)["']/i);
  if (!m) return null;
  try {
    const url = new URL(m[1], base);
    return url.hostname === base.hostname ? url.toString() : null;
  } catch {
    return null;
  }
}

export interface WebsiteScan {
  ok: boolean;
  emails: string[];
  socials?: ProspectEnrichment["socials"];
}

/** Scan a prospect's website (homepage + contact page) for emails and socials. */
export async function scanWebsite(website: string): Promise<WebsiteScan> {
  let base: URL;
  try {
    base = new URL(website);
  } catch {
    return { ok: false, emails: [] };
  }
  const home = await fetchHtml(base.toString());
  if (home === null) return { ok: false, emails: [] };

  const emails = new Set(extractEmails(home));
  let socials = extractSocials(home);

  const contactPath = findContactPath(home, base);
  if (contactPath) {
    const contact = await fetchHtml(contactPath);
    if (contact) {
      for (const e of extractEmails(contact)) emails.add(e);
      socials = socials ?? extractSocials(contact);
    }
  }
  return { ok: true, emails: [...emails].slice(0, 10), socials };
}

/* ------------------------------------------------------------------ */
/* Hunter.io                                                           */
/* ------------------------------------------------------------------ */

interface HunterEmail {
  value?: string;
  type?: string;
  confidence?: number;
  first_name?: string | null;
  last_name?: string | null;
  position?: string | null;
}

/** Hunter Domain Search — business emails known for a domain (max 10 = free tier page). */
export async function hunterDomainSearch(domain: string, apiKey: string): Promise<ProspectEmail[]> {
  const url = `https://api.hunter.io/v2/domain-search?domain=${encodeURIComponent(domain)}&limit=10`;
  const res = await fetch(url, {
    headers: { "X-API-KEY": apiKey },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) return [];
  const json = (await res.json().catch(() => ({}))) as { data?: { emails?: HunterEmail[] } };
  return (json.data?.emails ?? [])
    .filter((e): e is HunterEmail & { value: string } => Boolean(e.value))
    .map((e) => ({
      value: e.value.toLowerCase(),
      source: "hunter" as const,
      confidence: typeof e.confidence === "number" ? e.confidence : null,
      name: [e.first_name, e.last_name].filter(Boolean).join(" ") || null,
      position: e.position ?? null,
    }));
}

/** Quick key check against the Hunter account endpoint. */
export async function verifyHunterKey(key: string): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch("https://api.hunter.io/v2/account", {
    headers: { "X-API-KEY": key },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (res.ok) return { ok: true };
  const json = (await res.json().catch(() => ({}))) as { errors?: Array<{ details?: string }> };
  return { ok: false, error: json.errors?.[0]?.details ?? `HTTP ${res.status}` };
}

/* ------------------------------------------------------------------ */
/* Companies House (UK registry, free)                                 */
/* ------------------------------------------------------------------ */

interface ChItem {
  title?: string;
  company_number?: string;
  company_status?: string;
  address_snippet?: string;
  date_of_creation?: string;
}

/** Best Companies House match for a business name (HTTP Basic, key as username). */
export async function companiesHouseSearch(
  name: string,
  apiKey: string,
): Promise<CompaniesHouseMatch | null> {
  const url = `https://api.company-information.service.gov.uk/search/companies?q=${encodeURIComponent(name)}&items_per_page=1`;
  const res = await fetch(url, {
    headers: { Authorization: `Basic ${Buffer.from(`${apiKey}:`).toString("base64")}` },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) return null;
  const json = (await res.json().catch(() => ({}))) as { items?: ChItem[] };
  const item = json.items?.[0];
  if (!item?.company_number || !item.title) return null;
  return {
    companyNumber: item.company_number,
    title: item.title,
    status: item.company_status ?? null,
    address: item.address_snippet ?? null,
    incorporatedOn: item.date_of_creation ?? null,
  };
}

/** Key check: search for a known company; 401 means a bad key. */
export async function verifyCompaniesHouseKey(key: string): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch(
    "https://api.company-information.service.gov.uk/search/companies?q=test&items_per_page=1",
    {
      headers: { Authorization: `Basic ${Buffer.from(`${key}:`).toString("base64")}` },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    },
  );
  return res.ok ? { ok: true } : { ok: false, error: `HTTP ${res.status}` };
}

/* ------------------------------------------------------------------ */
/* Combined enrichment                                                 */
/* ------------------------------------------------------------------ */

export interface EnrichInput {
  name: string;
  website: string | null;
  existingEmails: ProspectEmail[];
  /** The prospect's previously stored enrichment, so a transiently-failed source
   * (429/timeout/removed key) preserves the prior value instead of nulling it. */
  prior?: ProspectEnrichment | null;
}

export interface EnrichResult {
  emails: ProspectEmail[];
  enrichment: ProspectEnrichment;
}

/** Run every available source for one prospect and merge with existing emails
 * (dedup by address; a Hunter hit upgrades a bare website hit in place). */
export async function enrichProspect(input: EnrichInput): Promise<EnrichResult> {
  const cfg = await getLeadFinderConfig();
  // Demo sentinel: synthesize website + Hunter + Companies House enrichment.
  if (cfg.demo) return demoEnrich(input.name, input.website, input.existingEmails);
  const domain = domainFromWebsite(input.website);
  const sources: ProspectEnrichment["sources"] = [];

  const [scan, hunterEmails, ch] = await Promise.all([
    input.website ? scanWebsite(input.website) : Promise.resolve(null),
    domain && cfg.hunterApiKey ? hunterDomainSearch(domain, cfg.hunterApiKey).catch(() => []) : Promise.resolve([]),
    cfg.companiesHouseApiKey
      ? companiesHouseSearch(input.name, cfg.companiesHouseApiKey).catch(() => null)
      : Promise.resolve(null),
  ]);

  const byValue = new Map<string, ProspectEmail>();
  for (const e of input.existingEmails) byValue.set(e.value, e);
  if (scan) {
    sources.push("website");
    for (const value of scan.emails) {
      if (!byValue.has(value)) byValue.set(value, { value, source: "website" });
    }
  }
  if (cfg.hunterApiKey && domain) {
    sources.push("hunter");
    for (const e of hunterEmails) {
      // Hunter is richer than a scrape and wins — but merge rather than replace, so
      // a later Hunter hit missing a name/confidence/position can't wipe richer
      // person data captured on a prior enrichment.
      const prev = byValue.get(e.value);
      byValue.set(
        e.value,
        prev
          ? { ...prev, ...e, name: e.name ?? prev.name, confidence: e.confidence ?? prev.confidence, position: e.position ?? prev.position }
          : e,
      );
    }
  }
  if (cfg.companiesHouseApiKey) sources.push("companies_house");

  return {
    emails: [...byValue.values()].slice(0, 15),
    enrichment: {
      enrichedAt: new Date().toISOString(),
      // Only overwrite a field when this run's source actually produced a value;
      // otherwise keep the prior enrichment so a transient failure doesn't erase it.
      websiteOk: scan ? scan.ok : input.prior?.websiteOk,
      socials: scan?.socials ?? input.prior?.socials,
      companiesHouse: ch ?? input.prior?.companiesHouse ?? null,
      sources,
    },
  };
}
