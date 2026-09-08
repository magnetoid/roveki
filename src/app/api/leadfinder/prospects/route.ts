import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { listProspects, saveProspects } from "@/lib/growth/prospects";
import { audit } from "@/lib/audit";
import type { PlaceResult, ProspectStatus } from "@/lib/leadfinder/types";

export const dynamic = "force-dynamic";

const STATUSES: ProspectStatus[] = ["new", "imported", "dismissed"];

const saveSchema = z
  .object({
    places: z.custom<PlaceResult[]>().optional(), // route Array.isArray-guards + filters each row itself
    searchQuery: z.custom<string>().optional(),
  })
  .passthrough();

/** List saved prospects (optionally by status). */
export async function GET(req: Request) {
  try {
    await requireRole(...ROLE_SETS.salesUp);
    const off = await guardPlugin("leadfinder");
    if (off) return off;
    const raw = new URL(req.url).searchParams.get("status");
    const status = STATUSES.includes(raw as ProspectStatus) ? (raw as ProspectStatus) : undefined;
    return NextResponse.json({ prospects: await listProspects(status) });
  } catch (err) {
    return handleApiError(err);
  }
}

/** Save search hits as prospects (upsert by Google place id). */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const off = await guardPlugin("leadfinder");
    if (off) return off;

    const parsed = await parseBody(req, saveSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const places = (Array.isArray(b.places) ? b.places : []).filter(
      (p) => p && typeof p.placeId === "string" && typeof p.name === "string",
    );
    if (!places.length) return NextResponse.json({ error: "Nothing to save." }, { status: 400 });
    if (places.length > 60) return NextResponse.json({ error: "Too many places in one save." }, { status: 400 });

    const saved = await saveProspects(places, b.searchQuery?.trim() || "", user.id);
    await audit({
      userId: user.id,
      action: "prospect.save",
      entity: "lead_prospect",
      detail: { count: saved.length, searchQuery: b.searchQuery ?? null },
    });
    return NextResponse.json({ ok: true, prospects: saved });
  } catch (err) {
    return handleApiError(err, { tag: "[leadfinder/prospects] save failed:" });
  }
}
