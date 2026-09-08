/**
 * Lead Finder plugin — shared types (client-safe, no DB import; same split as
 * automation/types.ts). A "prospect" is a business found via Google Places
 * Text Search, optionally enriched (website scan / Hunter.io / Companies
 * House) and finally imported as a CRM contact.
 */

/** An email address discovered for a prospect, with where it came from. */
export interface ProspectEmail {
  value: string;
  source: "website" | "hunter";
  /** Hunter confidence score 0–100 (website scrapes have none). */
  confidence?: number | null;
  /** Person the address belongs to, when known (Hunter). */
  name?: string | null;
  position?: string | null;
}

/** Companies House match (free UK registry) for a prospect. */
export interface CompaniesHouseMatch {
  companyNumber: string;
  title: string;
  status: string | null; // active | dissolved | ...
  address: string | null;
  incorporatedOn: string | null; // ISO date
}

/** Everything the enrichment pass learned, stored as one blob on the prospect. */
export interface ProspectEnrichment {
  /** ISO timestamp of the last enrichment run. */
  enrichedAt: string;
  /** Social profiles found on the prospect's website. */
  socials?: { facebook?: string; instagram?: string; linkedin?: string; twitter?: string };
  /** Whether the website was reachable when scanned. */
  websiteOk?: boolean;
  companiesHouse?: CompaniesHouseMatch | null;
  /** Sources that ran (for the UI to explain what happened). */
  sources: Array<"website" | "hunter" | "companies_house">;
}

export type ProspectStatus = "new" | "imported" | "dismissed";

/** One Google Places Text Search hit, normalized for the UI. */
export interface PlaceResult {
  placeId: string;
  name: string;
  address: string | null;
  phone: string | null;
  website: string | null;
  category: string | null;
  rating: number | null;
  ratingCount: number | null;
  businessStatus: string | null;
  mapsUrl: string | null;
}
