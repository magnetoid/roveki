import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import { createAutomation } from "@/lib/automation/store";
import { getRecipe } from "@/lib/automation/recipes";

export const dynamic = "force-dynamic";

const fromRecipeSchema = z
  .object({
    recipeId: z.custom<string>().optional(), // unknown ids fall through to the 400 below
  })
  .passthrough();

/** Create a new automation from a prebuilt recipe (sales+). It lands disabled +
 * approval-first (the createAutomation defaults) with a canvas, so it opens in
 * the visual builder ready to review before enabling. */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("automation");
    if (pluginOff) return pluginOff;
    const parsed = await parseBody(req, fromRecipeSchema);
    if (!parsed.ok) return parsed.response;
    const { recipeId } = parsed.data;
    const recipe = recipeId ? getRecipe(recipeId) : null;
    if (!recipe) return NextResponse.json({ error: "Unknown recipe" }, { status: 400 });

    const id = await createAutomation(
      { name: recipe.name, description: recipe.description, trigger: recipe.trigger, steps: recipe.steps, withCanvas: true },
      user.id,
    );
    await audit({ userId: user.id, action: "automation.from_recipe", entity: "automation", entityId: id, detail: { recipeId } });
    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return handleApiError(err, { tag: "[automations] from-recipe failed:" });
  }
}
