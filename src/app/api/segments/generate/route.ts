import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { aiConfigured } from "@/lib/crm/ai-summary";
import { aiRateLimit } from "@/lib/net/ai-rate";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { generateSegment } from "@/lib/segments/generate";
import { previewCount } from "@/lib/segments/service";
import { describeCriteria } from "@/lib/segments/describe";
import { audit } from "@/lib/audit";
import { guardPlugin } from "@/lib/plugins";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Pure laxness mirror of the old cast — the route validates via `!description.trim()`.
const generateSchema = z
  .object({
    description: z.custom<string>().optional(), // route validates via `!description || !description.trim()`
  })
  .passthrough();

/** Turn a natural-language description into a previewable segment (no save). */
export async function POST(req: Request) {
  try {
    // salesUp (crm/sales/manager/admin) — matches every sibling segment route; a
    // bare requireUser let the commerce-blind `support` role generate segments
    // (an AI-cost + customer-data operation) it must not reach (audit #29).
    const user = await requireRole(...ROLE_SETS.salesUp);
    // Rules and strategies are built from store data: nothing to generate while the store is off.
    const off = await guardPlugin("store");
    if (off) return off;
    if (!(await aiConfigured())) {
      return NextResponse.json({ error: "AI isn't configured. Add a model in Settings → AI." }, { status: 503 });
    }
    const limited = await aiRateLimit(user.id, "segment-gen", 20);
    if (limited) return limited;
    const parsed = await parseBody(req, generateSchema);
    if (!parsed.ok) return parsed.response;
    const { description } = parsed.data;
    if (!description || !description.trim()) {
      return NextResponse.json({ error: "Describe the customers you want." }, { status: 400 });
    }

    const gen = await generateSegment(description);
    const [count] = await Promise.all([previewCount(gen.criteria)]);
    await audit({ userId: user.id, action: "segment.ai_generate", entity: "segment", detail: { description: description.slice(0, 120), count } });

    return NextResponse.json({
      name: gen.name,
      category: gen.category,
      criteria: gen.criteria,
      description: describeCriteria(gen.criteria),
      count,
    });
  } catch (err) {
    return handleApiError(err, { tag: "[segments/generate] failed:" });
  }
}
