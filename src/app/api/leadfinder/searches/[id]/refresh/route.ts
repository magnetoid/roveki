import { NextResponse } from "next/server";
import { requireRole, AuthError } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { guardPlugin } from "@/lib/plugins";
import { getSearch, upsertSearch } from "@/lib/leadfinder/searches";
import { searchPlaces } from "@/lib/leadfinder/places";
import { matchPlacesToCustomers } from "@/lib/growth/prospect-match";
import { prospectStatusByPlaceIds } from "@/lib/growth/prospects";

export const dynamic = "force-dynamic";

/** Re-scrape a saved search (page 1) and replace its cached results. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const me = await requireRole(...ROLE_SETS.salesUp);
    const off = await guardPlugin("leadfinder");
    if (off) return off;
    const { id } = await params;
    const existing = await getSearch(Number(id));
    if (!existing) return NextResponse.json({ error: "Search not found." }, { status: 404 });

    const minRating = existing.minRating != null ? Number(existing.minRating) : null;
    const result = await searchPlaces({ query: existing.query, pageToken: null, minRating });
    const search = await upsertSearch(
      { query: existing.query, minRating, results: result.places, nextPageToken: result.nextPageToken ?? null },
      me.id,
    );
    const [saved, matches] = await Promise.all([
      prospectStatusByPlaceIds(result.places.map((p) => p.placeId)),
      matchPlacesToCustomers(result.places),
    ]);
    return NextResponse.json({ search, saved, matches });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    const status = typeof (err as { status?: number })?.status === "number" ? (err as { status: number }).status : 500;
    console.error("[leadfinder/searches/refresh] failed:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "failed" }, { status });
  }
}
