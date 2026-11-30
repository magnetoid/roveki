import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";
import { saveDynamicNewsletterSettings } from "@/lib/settings";
import { validateShopLinkPattern } from "@/lib/dynamic-newsletters/links";

export const dynamic = "force-dynamic";

const schema = z.object({
  shopLinkPattern: z.string().max(500),
  fillCategoryIds: z.array(z.number().int().positive()).max(50),
});

/**
 * Save the Dynamic newsletters settings. Deliberately NOT plugin-gated: this is
 * the plugin's own setup, done before it is switched on (as with the other
 * plugins' setup routes under /api/admin/plugins).
 */
export async function PUT(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, schema);
    if (!parsed.ok) return parsed.response;
    const error = validateShopLinkPattern(parsed.data.shopLinkPattern);
    if (error) return NextResponse.json({ error }, { status: 400 });
    const saved = await saveDynamicNewsletterSettings(parsed.data);
    await audit({
      userId: user.id,
      action: "plugin.dynamic-newsletters.update",
      entity: "plugin",
      detail: { shopLinkPattern: saved.shopLinkPattern, fillCategories: saved.fillCategoryIds.length },
    });
    return NextResponse.json({ ok: true, settings: saved });
  } catch (err) {
    return handleApiError(err, { tag: "[plugins/dynamic-newsletters] save failed:" });
  }
}
