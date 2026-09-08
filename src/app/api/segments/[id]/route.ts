import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSegment, updateSegment, deleteSegment } from "@/lib/segments/service";
import { guardRole, getCurrentUser } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { audit } from "@/lib/audit";
import { parseBody } from "@/lib/net/parse-body";
import type { SegmentCriteria } from "@/lib/segments/types";

/** Coerce arbitrary request JSON into only the fields updateSegment accepts, so
 * unknown/tenant/system columns can never reach the DB .set(). */
function pickSegmentPatch(raw: Record<string, unknown>): Parameters<typeof updateSegment>[1] {
  const input: Parameters<typeof updateSegment>[1] = {};
  if (typeof raw.name === "string") input.name = raw.name;
  if (typeof raw.description === "string") input.description = raw.description;
  if (raw.criteria && typeof raw.criteria === "object") input.criteria = raw.criteria as SegmentCriteria;
  if (typeof raw.omnisendTag === "string") input.omnisendTag = raw.omnisendTag;
  if (typeof raw.color === "string" || raw.color === null) input.color = raw.color as string | null;
  if (typeof raw.pushEnabled === "boolean") input.pushEnabled = raw.pushEnabled;
  if (typeof raw.pushProperties === "boolean") input.pushProperties = raw.pushProperties;
  if (typeof raw.pushEvent === "string" || raw.pushEvent === null) input.pushEvent = raw.pushEvent as string | null;
  return input;
}

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

function parseId(id: string): number | null {
  const n = Number(id);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function GET(_req: NextRequest, ctx: Ctx) {
  const denied = await guardRole(...ROLE_SETS.salesUp);
  if (denied) return denied;
  const id = parseId((await ctx.params).id);
  if (!id) return NextResponse.json({ error: "invalid id" }, { status: 400 });
  const segment = await getSegment(id);
  if (!segment) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ segment });
}

// Whole-body cast — `pickSegmentPatch` picks only the fields updateSegment accepts.
const patchSchema = z.custom<Record<string, unknown>>();

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const denied = await guardRole(...ROLE_SETS.salesUp);
  if (denied) return denied;
  const id = parseId((await ctx.params).id);
  if (!id) return NextResponse.json({ error: "invalid id" }, { status: 400 });
  const parsed = await parseBody(req, patchSchema);
  if (!parsed.ok) return parsed.response;
  const raw = parsed.data;
  const input = pickSegmentPatch(raw);
  const segment = await updateSegment(id, input);
  if (!segment) return NextResponse.json({ error: "not found" }, { status: 404 });
  const me = await getCurrentUser();
  await audit({ userId: me?.id ?? null, action: "segment.update", entity: "segment", entityId: id, detail: input });
  return NextResponse.json({ segment });
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const denied = await guardRole(...ROLE_SETS.salesUp);
  if (denied) return denied;
  const id = parseId((await ctx.params).id);
  if (!id) return NextResponse.json({ error: "invalid id" }, { status: 400 });
  await deleteSegment(id);
  return NextResponse.json({ ok: true });
}
