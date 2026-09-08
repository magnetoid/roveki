import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSegment, addManualMembers, removeManualMember } from "@/lib/segments/service";
import { guardRole, getCurrentUser } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { audit } from "@/lib/audit";
import { parseBody } from "@/lib/net/parse-body";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

function parseId(id: string): number | null {
  const n = Number(id);
  return Number.isInteger(n) && n > 0 ? n : null;
}

// Pure laxness mirror of the old casts — the route's own Array.isArray/typeof checks validate.
const addSchema = z.object({ keys: z.unknown().optional() }).passthrough(); // route reads via Array.isArray(body.keys)
const removeSchema = z.object({ key: z.unknown().optional() }).passthrough(); // route reads via `typeof body?.key === "string"`

/** Add hand-picked contacts to a MANUAL segment. Dynamic segments are rule-based,
 * so manual membership is refused there — it would be silently overwritten on the
 * next recompute. */
export async function POST(req: NextRequest, ctx: Ctx) {
  const denied = await guardRole(...ROLE_SETS.salesUp);
  if (denied) return denied;
  const id = parseId((await ctx.params).id);
  if (!id) return NextResponse.json({ error: "invalid id" }, { status: 400 });

  const seg = await getSegment(id);
  if (!seg) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (seg.mode !== "manual") {
    return NextResponse.json(
      { error: "This is a dynamic (rule-based) segment — its members come from its rules. Create a manual segment to add contacts by hand." },
      { status: 400 },
    );
  }

  const parsed = await parseBody(req, addSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const keys = Array.isArray(body.keys) ? body.keys.filter((k): k is string => typeof k === "string" && k.trim() !== "") : [];
  if (!keys.length) return NextResponse.json({ error: "No contacts provided." }, { status: 400 });
  // Bound a single request so a pasted list can't blow the payload/DB in one shot.
  if (keys.length > 1000) return NextResponse.json({ error: "Add at most 1000 contacts at a time." }, { status: 400 });

  const added = await addManualMembers(id, keys);
  const user = await getCurrentUser();
  await audit({ userId: user?.id, action: "segment.members_added", entity: "segment", entityId: id, detail: { count: added } });
  const updated = await getSegment(id);
  return NextResponse.json({ ok: true, added, memberCount: updated?.memberCount ?? null });
}

/** Remove one hand-added contact from a manual segment (?key= or JSON { key }). */
export async function DELETE(req: NextRequest, ctx: Ctx) {
  const denied = await guardRole(...ROLE_SETS.salesUp);
  if (denied) return denied;
  const id = parseId((await ctx.params).id);
  if (!id) return NextResponse.json({ error: "invalid id" }, { status: 400 });

  const seg = await getSegment(id);
  if (!seg) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (seg.mode !== "manual") {
    return NextResponse.json({ error: "Members of a dynamic segment are set by its rules." }, { status: 400 });
  }

  const urlKey = req.nextUrl.searchParams.get("key");
  let body: { key?: unknown } | null = null;
  if (!urlKey) {
    const parsed = await parseBody(req, removeSchema);
    if (!parsed.ok) return parsed.response;
    body = parsed.data;
  }
  const key = (urlKey ?? (typeof body?.key === "string" ? body.key : "")).trim();
  if (!key) return NextResponse.json({ error: "No contact specified." }, { status: 400 });

  await removeManualMember(id, key);
  const user = await getCurrentUser();
  await audit({ userId: user?.id, action: "segment.member_removed", entity: "segment", entityId: id, detail: { key } });
  const updated = await getSegment(id);
  return NextResponse.json({ ok: true, memberCount: updated?.memberCount ?? null });
}
