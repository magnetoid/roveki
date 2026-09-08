import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { sendPush, type PushTarget } from "@/lib/push";
import { guardPlugin } from "@/lib/plugins";
import { audit } from "@/lib/audit";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Pure laxness mirror of the old cast — the route's own checks/coercions validate.
const sendSchema = z
  .object({
    title: z.custom<string>().optional(), // required-check via `body.title?.trim()`; passed to sendPush
    body: z.custom<string>().optional(), // passed to sendPush payload
    url: z.custom<string>().optional(), // passed to sendPush payload
    target: z.custom<string>().optional(), // compared to "customer" / "segment"
    segmentId: z.unknown().optional(), // route coerces via Number(body.segmentId)
    customerKey: z.custom<string>().optional(), // passed to the customer PushTarget
  })
  .passthrough();

/** Send a Web Push notification. Manager+ only. */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.managerUp);
    const off = await guardPlugin("webpush");
    if (off) return off;
    const parsed = await parseBody(req, sendSchema);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    if (!body.title?.trim()) return NextResponse.json({ error: "A title is required" }, { status: 400 });

    let target: PushTarget;
    if (body.target === "customer" && body.customerKey) {
      target = { type: "customer", customerKey: body.customerKey };
    } else if (body.target === "segment" && body.segmentId != null) {
      target = { type: "segment", segmentId: Number(body.segmentId) };
    } else {
      target = { type: "all" };
    }

    const result = await sendPush(target, { title: body.title, body: body.body, url: body.url }, user.id);
    await audit({ userId: user.id, action: "push.send", entity: "push", detail: { target, ...result } });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return handleApiError(err, { tag: "[push/send] POST failed:" });
  }
}
