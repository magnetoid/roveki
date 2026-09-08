import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { saveSignature } from "@/lib/user/signature";

export const dynamic = "force-dynamic";

const signatureSchema = z
  .object({
    html: z.unknown().optional(), // route coerces via String(b.html ?? "")
    text: z.unknown().optional(),
  })
  .passthrough();

/** Save the current user's email signature (rich HTML + plain-text). */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const parsed = await parseBody(req, signatureSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    await saveSignature(user.id, String(b.html ?? ""), String(b.text ?? ""));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err, { tag: "[settings/signature] failed:" });
  }
}
