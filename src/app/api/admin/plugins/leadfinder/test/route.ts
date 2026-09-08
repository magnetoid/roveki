import { NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { getLeadFinderConfig } from "@/lib/settings";
import { verifyGoogleKey } from "@/lib/leadfinder/places";
import { verifyCompaniesHouseKey, verifyHunterKey } from "@/lib/leadfinder/enrich";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";

/** Validate the saved Lead Finder keys against their live APIs. */
export async function POST() {
  try {
    await requireRole(...ROLE_SETS.adminOnly);
    const cfg = await getLeadFinderConfig();
    if (!cfg.googleMapsApiKey) {
      return NextResponse.json({ ok: false, error: "No Google Maps API key saved yet." });
    }
    const [google, hunter, companiesHouse] = await Promise.all([
      verifyGoogleKey(cfg.googleMapsApiKey),
      cfg.hunterApiKey ? verifyHunterKey(cfg.hunterApiKey) : Promise.resolve(null),
      cfg.companiesHouseApiKey ? verifyCompaniesHouseKey(cfg.companiesHouseApiKey) : Promise.resolve(null),
    ]);
    const ok = google.ok && (hunter?.ok ?? true) && (companiesHouse?.ok ?? true);
    return NextResponse.json({ ok, google, hunter, companiesHouse });
  } catch (err) {
    return handleApiError(err, { tag: "[plugins/leadfinder] test failed:" });
  }
}
