import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole, AuthError } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { listPopups, createPopup } from "@/lib/crm/tracking";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const createPopupSchema = z.object({
  name: z.string().trim().min(1, "Name and title are required"),
  title: z.string().trim().min(1, "Name and title are required"),
  enabled: z.boolean().optional(),
  trigger: z.string().optional(),
  triggerValue: z.union([z.number(), z.string()]).nullish(),
  body: z.string().nullish(),
  ctaText: z.string().nullish(),
  ctaUrl: z.string().nullish(),
});

export async function GET() {
  try {
    await requireRole(...ROLE_SETS.managerUp);
    const pluginOff = await guardPlugin("tracking");
    if (pluginOff) return pluginOff;
    return NextResponse.json({ popups: await listPopups() });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp);
    const pluginOff = await guardPlugin("tracking");
    if (pluginOff) return pluginOff;
    const parsed = await parseBody(req, createPopupSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const popup = await createPopup(
      {
        name: b.name,
        title: b.title,
        enabled: b.enabled ?? false,
        trigger: b.trigger ?? "time",
        triggerValue: b.triggerValue == null || b.triggerValue === "" ? null : Number(b.triggerValue),
        body: b.body ?? null,
        ctaText: b.ctaText ?? null,
        ctaUrl: b.ctaUrl ?? null,
      },
      user.id,
    );
    await audit({ userId: user.id, action: "popup.create", entity: "popup", entityId: popup.id, detail: { name: popup.name } });
    return NextResponse.json({ ok: true, popup });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ error: err instanceof Error ? err.message : "failed" }, { status: 500 });
  }
}
