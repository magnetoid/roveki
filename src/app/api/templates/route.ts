import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser, requireRole, AuthError } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { listTemplates, createTemplate } from "@/lib/messaging/templates-store";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const createTemplateSchema = z.object({
  name: z.string().trim().min(1, "Name and body are required"),
  body: z.string().min(1, "Name and body are required"),
  channel: z.string().optional(),
  category: z.string().nullish(),
  subject: z.string().nullish(),
  format: z.string().optional(),
  designDoc: z.unknown().optional(),
  enabled: z.boolean().optional(),
});

/** List templates. Any signed-in user (the composer reads these). Pass
 * ?channel=email to get that channel's templates plus the "any" ones. */
export async function GET(req: Request) {
  try {
    await requireUser();
    const channel = new URL(req.url).searchParams.get("channel") ?? undefined;
    const templates = await listTemplates(channel);
    return NextResponse.json({ templates });
  } catch (err) {
    return handleApiError(err);
  }
}

/** Create a template. Manager+ only. */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp);
    const parsed = await parseBody(req, createTemplateSchema);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const tpl = await createTemplate(
      {
        name: body.name,
        channel: body.channel ?? "any",
        category: body.category ?? null,
        subject: body.subject ?? null,
        body: body.body,
        format: body.format ?? "plain",
        designDoc: body.designDoc ?? null,
        enabled: body.enabled ?? true,
      },
      user.id,
    );
    await audit({
      userId: user.id,
      action: "template.create",
      entity: "template",
      entityId: tpl.id,
      detail: { name: tpl.name, channel: tpl.channel },
    });
    return NextResponse.json({ ok: true, template: tpl });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ error: err instanceof Error ? err.message : "failed" }, { status: 500 });
  }
}
