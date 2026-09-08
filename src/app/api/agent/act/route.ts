import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { executeAction, parseAction } from "@/lib/agent/agent-actions";

export const dynamic = "force-dynamic";

const actSchema = z
  .object({
    action: z.unknown().optional(), // parseAction() does the real validation
  })
  .passthrough();

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const parsed = await parseBody(req, actSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const action = parseAction(b.action);
    if (!action) return NextResponse.json({ error: "Invalid or unsupported action." }, { status: 400 });
    const result = await executeAction(action, user.id);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err, { tag: "[agent/act] failed:" });
  }
}
