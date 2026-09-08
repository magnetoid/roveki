/**
 * Google Places API (New) — Text Search client for the Lead Finder plugin.
 * Docs: https://developers.google.com/maps/documentation/places/web-service/text-search
 *
 * One POST per page; the field mask below includes phone + website, which
 * bills at the Enterprise SKU — keep pageSize at 20 and paginate on demand
 * rather than prefetching. Text Search caps out at 60 results per query.
 */
import { getLeadFinderConfig, isLeadFinderDemoKey } from "@/lib/settings";
import { demoSearch } from "@/lib/leadfinder/demo";
import type { PlaceResult } from "@/lib/leadfinder/types";

const SEARCH_URL = "https://places.googleapis.com/v1/places:searchText";

// Everything the prospect table needs, and nothing more — each extra field
// can bump the billing SKU.
const FIELD_MASK = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.nationalPhoneNumber",
  "places.internationalPhoneNumber",
  "places.websiteUri",
  "places.rating",
  "places.userRatingCount",
  "places.primaryTypeDisplayName",
  "places.types",
  "places.businessStatus",
  "places.googleMapsUri",
  "nextPageToken",
].join(",");

interface RawPlace {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  nationalPhoneNumber?: string;
  internationalPhoneNumber?: string;
  websiteUri?: string;
  rating?: number;
  userRatingCount?: number;
  primaryTypeDisplayName?: { text?: string };
  types?: string[];
  businessStatus?: string;
  googleMapsUri?: string;
}

export interface PlaceSearchParams {
  /** Free-text query — works best as "what in where", e.g. "beauty clinic in Leeds". */
  query: string;
  /** Continue a previous search (all other params must match the first page). */
  pageToken?: string | null;
  /** Only places rated at least this (0.5 steps, e.g. 4.0). */
  minRating?: number | null;
}

export interface PlaceSearchResult {
  places: PlaceResult[];
  nextPageToken: string | null;
}

class PlacesError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "PlacesError";
    this.status = status;
  }
}

function humanizeType(raw: RawPlace): string | null {
  const primary = raw.primaryTypeDisplayName?.text?.trim();
  if (primary) return primary;
  const t = raw.types?.find((x) => x !== "point_of_interest" && x !== "establishment");
  return t ? t.replace(/_/g, " ") : null;
}

function normalize(raw: RawPlace): PlaceResult | null {
  if (!raw.id || !raw.displayName?.text) return null;
  return {
    placeId: raw.id,
    name: raw.displayName.text,
    address: raw.formattedAddress ?? null,
    phone: raw.internationalPhoneNumber ?? raw.nationalPhoneNumber ?? null,
    website: raw.websiteUri ?? null,
    category: humanizeType(raw),
    rating: typeof raw.rating === "number" ? raw.rating : null,
    ratingCount: typeof raw.userRatingCount === "number" ? raw.userRatingCount : null,
    businessStatus: raw.businessStatus ?? null,
    mapsUrl: raw.googleMapsUri ?? null,
  };
}

/** Run one page of Text Search. Throws PlacesError with Google's message on failure. */
export async function searchPlaces(params: PlaceSearchParams): Promise<PlaceSearchResult> {
  const cfg = await getLeadFinderConfig();
  if (!cfg.googleMapsApiKey) {
    throw new PlacesError("Google Maps API key is not configured.", 503);
  }
  // Demo sentinel: return realistic sample clinics instead of calling Google.
  if (cfg.demo) {
    return demoSearch(params.query, params.minRating ?? null, params.pageToken ?? null);
  }

  const body: Record<string, unknown> = {
    textQuery: params.query,
    pageSize: 20,
  };
  if (params.pageToken) body.pageToken = params.pageToken;
  if (params.minRating && params.minRating > 0) body.minRating = params.minRating;

  const res = await fetch(SEARCH_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": cfg.googleMapsApiKey,
      "X-Goog-FieldMask": FIELD_MASK,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });

  const json = (await res.json().catch(() => ({}))) as {
    places?: RawPlace[];
    nextPageToken?: string;
    error?: { message?: string; status?: string };
  };
  if (!res.ok) {
    const msg = json.error?.message ?? `Google Places request failed (HTTP ${res.status}).`;
    // 4xx from Google is a config/query problem worth surfacing verbatim.
    throw new PlacesError(msg, res.status >= 500 ? 502 : res.status);
  }

  return {
    places: (json.places ?? []).map(normalize).filter((p): p is PlaceResult => p !== null),
    nextPageToken: json.nextPageToken ?? null,
  };
}

/** Cheapest possible key check: an ids-only search for one result. */
export async function verifyGoogleKey(key: string): Promise<{ ok: boolean; error?: string }> {
  if (isLeadFinderDemoKey(key)) return { ok: true };
  const res = await fetch(SEARCH_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask": "places.id",
    },
    body: JSON.stringify({ textQuery: "cafe in London", pageSize: 1 }),
    signal: AbortSignal.timeout(15_000),
  });
  if (res.ok) return { ok: true };
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
  return { ok: false, error: json.error?.message ?? `HTTP ${res.status}` };
}
