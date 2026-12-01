import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { aiConfigured } from "@/lib/crm/ai-summary";
import { aiRateLimit } from "@/lib/net/ai-rate";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin, isStoreOn } from "@/lib/plugins";
import { generateAutomation } from "@/lib/automation/generate";
import { createAutomation } from "@/lib/automation/store";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const generateSchema = z
  .object({
    description: z.custom<string>().optional(), // route hand-validates .trim() below
  })
  .passthrough();

/** Turn a natural-language description into a DRAFT automation. Created
 * disabled with autoSend off — the human reviews it in the builder before
 * anything can run (AI proposes, humans approve). */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const off = await guardPlugin("automation");
    if (off) return off;
    if (!(await aiConfigured())) {
      return NextResponse.json({ error: "AI isn't configured. Add a model in Settings → AI." }, { status: 503 });
    }
    const limited = await aiRateLimit(user.id, "automation-gen", 20);
    if (limited) return limited;
    const parsed = await parseBody(req, generateSchema);
    if (!parsed.ok) return parsed.response;
    const { description } = parsed.data;
    if (!description || !description.trim()) {
      return NextResponse.json({ error: "Describe the automation you want." }, { status: 400 });
    }

    const gen = await generateAutomation(description, { storeOn: await isStoreOn() });
    const id = await createAutomation(
      { name: gen.name, description: gen.description || description.trim().slice(0, 300), trigger: gen.trigger, steps: gen.steps },
      user.id,
    );
    await audit({
      userId: user.id,
      action: "automation.ai_generate",
      entity: "automation",
      entityId: id,
      detail: { description: description.slice(0, 120), steps: gen.steps.length },
    });

    return NextResponse.json({ ok: true, id, name: gen.name, steps: gen.steps.length });
  } catch (err) {
    return handleApiError(err, { tag: "[automations/generate] failed:" });
  }
}
