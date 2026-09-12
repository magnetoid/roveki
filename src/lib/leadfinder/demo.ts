/**
 * Lead Finder DEMO mode. Activated by setting the Google Maps API key to the
 * sentinel "demo" (see isLeadFinderDemoKey). Returns realistic sample clinics
 * and simulated enrichment (website + Hunter + Companies House) so the whole
 * Lead Finder flow — search → save → enrich → import — can be exercised without
 * any live API keys or billing. Results are clearly badged as sample data in the
 * UI; nothing here hits the network.
 */
import type { PlaceResult, ProspectEmail, ProspectEnrichment } from "@/lib/leadfinder/types";

const PAGE = 8;

/** A curated set of UK aesthetic / skincare clinics (the ideal-customer profile
 * for a B2B skincare distributor). Shaped exactly like normalize() output. */
export const DEMO_PLACES: PlaceResult[] = [
  { placeId: "demo-mcr-1", name: "Glow Aesthetic Clinic", address: "12 King St, Manchester M2 6AG, UK", phone: "+44 161 123 4567", website: "https://glowaesthetic.co.uk", category: "Skin care clinic", rating: 4.8, ratingCount: 214, businessStatus: "OPERATIONAL", mapsUrl: "https://www.google.com/maps/search/?api=1&query=Glow+Aesthetic+Clinic+Manchester" },
  { placeId: "demo-mcr-2", name: "Northern Skin & Laser", address: "48 Deansgate, Manchester M3 2FN, UK", phone: "+44 161 222 8890", website: "https://northernskinlaser.co.uk", category: "Medical spa", rating: 4.6, ratingCount: 132, businessStatus: "OPERATIONAL", mapsUrl: "https://www.google.com/maps/search/?api=1&query=Northern+Skin+Laser+Manchester" },
  { placeId: "demo-ldn-1", name: "Belgravia Skin Studio", address: "5 Elizabeth St, London SW1W 9RB, UK", phone: "+44 20 7946 1122", website: "https://belgraviaskin.com", category: "Aesthetic clinic", rating: 4.9, ratingCount: 398, businessStatus: "OPERATIONAL", mapsUrl: "https://www.google.com/maps/search/?api=1&query=Belgravia+Skin+Studio+London" },
  { placeId: "demo-ldn-2", name: "Harley Rejuvenation Rooms", address: "88 Harley St, London W1G 7HR, UK", phone: "+44 20 7580 3344", website: "https://harleyrejuvenation.co.uk", category: "Aesthetic clinic", rating: 4.7, ratingCount: 501, businessStatus: "OPERATIONAL", mapsUrl: "https://www.google.com/maps/search/?api=1&query=Harley+Rejuvenation+Rooms+London" },
  { placeId: "demo-ldn-3", name: "The Glasshouse Lounge Shoreditch", address: "22 Rivington St, London EC2A 3DU, UK", phone: "+44 20 7033 9911", website: null, category: "Beauty salon", rating: 4.3, ratingCount: 76, businessStatus: "OPERATIONAL", mapsUrl: "https://www.google.com/maps/search/?api=1&query=Glasshouse+Lounge+Shoreditch" },
  { placeId: "demo-lds-1", name: "Leeds Skin Health Clinic", address: "3 Park Row, Leeds LS1 5HD, UK", phone: "+44 113 245 6677", website: "https://leedsskinhealth.co.uk", category: "Skin care clinic", rating: 4.5, ratingCount: 118, businessStatus: "OPERATIONAL", mapsUrl: "https://www.google.com/maps/search/?api=1&query=Leeds+Skin+Health+Clinic" },
  { placeId: "demo-bir-1", name: "Birmingham Aesthetics & Wellness", address: "17 Colmore Row, Birmingham B3 2BJ, UK", phone: "+44 121 314 5566", website: "https://birminghamaesthetics.co.uk", category: "Medical spa", rating: 4.4, ratingCount: 91, businessStatus: "OPERATIONAL", mapsUrl: "https://www.google.com/maps/search/?api=1&query=Birmingham+Aesthetics+Wellness" },
  { placeId: "demo-gla-1", name: "Merchant City Skin Clinic", address: "60 Ingram St, Glasgow G1 1EX, UK", phone: "+44 141 552 7788", website: "https://merchantcityskin.co.uk", category: "Aesthetic clinic", rating: 4.7, ratingCount: 143, businessStatus: "OPERATIONAL", mapsUrl: "https://www.google.com/maps/search/?api=1&query=Merchant+City+Skin+Clinic+Glasgow" },
  { placeId: "demo-bri-1", name: "Clifton Face & Skin", address: "9 The Mall, Clifton, Bristol BS8 4DP, UK", phone: "+44 117 973 2211", website: "https://cliftonfaceandskin.co.uk", category: "Skin care clinic", rating: 4.8, ratingCount: 167, businessStatus: "OPERATIONAL", mapsUrl: "https://www.google.com/maps/search/?api=1&query=Clifton+Face+Skin+Bristol" },
  { placeId: "demo-liv-1", name: "Liverpool Laser & Skin", address: "24 Castle St, Liverpool L2 0NR, UK", phone: "+44 151 236 4455", website: "https://liverpoollaserskin.co.uk", category: "Laser hair removal service", rating: 4.2, ratingCount: 88, businessStatus: "OPERATIONAL", mapsUrl: "https://www.google.com/maps/search/?api=1&query=Liverpool+Laser+Skin" },
  { placeId: "demo-edi-1", name: "New Town Aesthetics Edinburgh", address: "41 George St, Edinburgh EH2 2HN, UK", phone: "+44 131 220 3399", website: "https://newtownaesthetics.co.uk", category: "Aesthetic clinic", rating: 4.9, ratingCount: 205, businessStatus: "OPERATIONAL", mapsUrl: "https://www.google.com/maps/search/?api=1&query=New+Town+Aesthetics+Edinburgh" },
  { placeId: "demo-not-1", name: "Lace Market Skin Clinic", address: "7 Stoney St, Nottingham NG1 1LG, UK", phone: "+44 115 941 6677", website: "https://lacemarketskin.co.uk", category: "Medical spa", rating: 4.6, ratingCount: 102, businessStatus: "OPERATIONAL", mapsUrl: "https://www.google.com/maps/search/?api=1&query=Lace+Market+Skin+Clinic+Nottingham" },
];

function tokens(query: string): string[] {
  const stop = new Set(["clinic", "skin", "beauty", "aesthetic", "aesthetics", "near", "with", "that", "find"]);
  return query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 4 && !stop.has(t));
}

/** Simulated Text Search: loosely match the query, apply the min-rating filter,
 * and paginate with an offset token ("demo:<n>") so "Load more" works too. */
export function demoSearch(
  query: string,
  minRating: number | null,
  pageToken: string | null,
): { places: PlaceResult[]; nextPageToken: string | null } {
  const ts = tokens(query);
  let matched = DEMO_PLACES.filter((p) => {
    const hay = `${p.name} ${p.category ?? ""} ${p.address ?? ""}`.toLowerCase();
    return ts.length === 0 || ts.some((t) => hay.includes(t));
  });
  // If a specific query matched nothing, fall back to the full list so the demo
  // always shows something.
  if (matched.length === 0) matched = DEMO_PLACES;
  if (minRating && minRating > 0) matched = matched.filter((p) => (p.rating ?? 0) >= minRating);

  const offset = pageToken?.startsWith("demo:") ? Number(pageToken.slice(5)) || 0 : 0;
  const slice = matched.slice(offset, offset + PAGE);
  const nextPageToken = offset + PAGE < matched.length ? `demo:${offset + PAGE}` : null;
  return { places: slice, nextPageToken };
}

function domainOf(website: string | null): string | null {
  if (!website) return null;
  try {
    return new URL(website).hostname.replace(/^www\./, "");
  } catch {
    return website.replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0] || null;
  }
}
function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 24);
}

// A small rotating cast so different prospects get different "people".
const PEOPLE = [
  { first: "Sarah", last: "Bennett", position: "Clinic Director", conf: 94 },
  { first: "James", last: "Carter", position: "Practice Manager", conf: 81 },
  { first: "Priya", last: "Sharma", position: "Lead Aesthetician", conf: 76 },
  { first: "Daniel", last: "OConnor", position: "Owner", conf: 88 },
];

/** Simulated enrichment for one prospect: a website catch-all, two Hunter-style
 * named contacts (with confidence + position), socials and a Companies House
 * match. Deterministic from the prospect name so re-enriching is stable. */
export function demoEnrich(
  name: string,
  website: string | null,
  existingEmails: ProspectEmail[],
): { emails: ProspectEmail[]; enrichment: ProspectEnrichment } {
  const domain = domainOf(website);
  const byValue = new Map<string, ProspectEmail>();
  for (const e of existingEmails) byValue.set(e.value, e);

  const sources: ProspectEnrichment["sources"] = [];
  let socials: ProspectEnrichment["socials"];

  if (domain) {
    sources.push("website");
    const info = `info@${domain}`;
    if (!byValue.has(info)) byValue.set(info, { value: info, source: "website" });

    // Hunter-style named contacts — the richer source, wins over the catch-all.
    sources.push("hunter");
    const pick = [PEOPLE[name.length % PEOPLE.length], PEOPLE[(name.length + 1) % PEOPLE.length]];
    for (const p of pick) {
      const value = `${p.first.toLowerCase()}@${domain}`;
      byValue.set(value, {
        value,
        source: "hunter",
        confidence: p.conf,
        name: `${p.first} ${p.last}`,
        position: p.position,
      });
    }
    socials = {
      facebook: `https://facebook.com/${slug(name)}`,
      instagram: `https://instagram.com/${slug(name)}`,
      linkedin: `https://www.linkedin.com/company/${slug(name)}`,
    };
  }

  sources.push("companies_house");
  const companiesHouse = {
    companyNumber: String(10_000_000 + (name.length * 137 + 42) % 89_999_999).padStart(8, "0"),
    title: `${name.toUpperCase()} LTD`,
    status: "active",
    address: "Registered office, United Kingdom",
    incorporatedOn: "2016-04-12",
  };

  return {
    emails: [...byValue.values()].slice(0, 15),
    enrichment: {
      enrichedAt: new Date().toISOString(),
      websiteOk: Boolean(domain),
      socials,
      companiesHouse,
      sources,
    },
  };
}
