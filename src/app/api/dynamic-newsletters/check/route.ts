import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { guardPlugin } from "@/lib/plugins";
import { checkReader } from "@/lib/dynamic-newsletters/context";
import { MAX_BOOK_PICKS } from "@/lib/dynamic-newsletters/slots";

export const dynamic = "force-dynamic";

const schema = z.object({
  email: z.string().email().max(320),
  productIds: z.array(z.number().int().positive()).max(MAX_BOOK_PICKS),
});

/**
 * "Check a reader" in the designer's books rail: the 3 books this email would
 * get today, and why. Read-only — nothing is written and nothing is audited.
 */
export async function POST(req: Request) {
  try {
    await requireRole(...ROLE_SETS.salesUp);
    const pluginOff = await guardPlugin("dynamic-newsletters");
    if (pluginOff) return pluginOff;
    const parsed = await parseBody(req, schema);
    if (!parsed.ok) return parsed.response;
    const { email, productIds } = parsed.data;
    return NextResponse.json(await checkReader(email, productIds));
  } catch (err) {
    return handleApiError(err, { tag: "[dynamic-newsletters] check failed:" });
  }
}
