import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole, AuthError } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { searchPlaces } from "@/lib/leadfinder/places";
import { prospectStatusByPlaceIds } from "@/lib/growth/prospects";
import { matchPlacesToCustomers } from "@/lib/growth/prospect-match";
import { upsertSearch, getSearchByKey } from "@/lib/leadfinder/searches";
import type { PlaceResult } from "@/lib/leadfinder/types";

export const dynamic = "force-dynamic";

// Pure laxness mirror of the old cast — the route trims/typeof-guards itself.
const searchSchema = z
  .object({
    query: z.custom<string>().optional(),
    pageToken: z.custom<string | null>().optional(),
    minRating: z.custom<number | null>().optional(), // route typeof-guards
  })
  .passthrough();

/** Search businesses via Google Places Text Search. The search is auto-saved as
 * a SHARED thread (cached results — re-opening never re-scrapes), badged with
 * which hits are already saved prospects and which are already customers. */
export async function POST(req: Request) {
  try {
    const me = await requireRole(...ROLE_SETS.salesUp);
    const off = await guardPlugin("leadfinder");
    if (off) return off;

    const parsed = await parseBody(req, searchSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const query = b.query?.trim();
    if (!query) return NextResponse.json({ error: "Enter what to search for." }, { status: 400 });
    const minRating = typeof b.minRating === "number" ? b.minRating : null;

    const result = await searchPlaces({ query, pageToken: b.pageToken ?? null, minRating });

    // Load-more (pageToken) appends to the existing thread; a fresh search replaces it.
    let merged: PlaceResult[] = result.places;
    if (b.pageToken) {
      const existing = await getSearchByKey(query);
      if (existing) {
        const seen = new Set(result.places.map((p) => p.placeId));
        merged = [...existing.results.filter((p) => !seen.has(p.placeId)), ...result.places];
      }
    }
    const search = await upsertSearch(
      { query, minRating, results: merged, nextPageToken: result.nextPageToken ?? null },
      me.id,
    );

    const [saved, matches] = await Promise.all([
      prospectStatusByPlaceIds(result.places.map((p) => p.placeId)),
      matchPlacesToCustomers(result.places),
    ]);
    return NextResponse.json({ ...result, search, saved, matches });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    const status = typeof (err as { status?: number })?.status === "number" ? (err as { status: number }).status : 500;
    console.error("[leadfinder/search] failed:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "failed" }, { status });
  }
}
