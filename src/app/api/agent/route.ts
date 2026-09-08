import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { canSeeCommerce, type Role } from "@/lib/roles";
import { getRoleAccess } from "@/lib/settings";
import { aiRateLimit } from "@/lib/net/ai-rate";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { runAgent, type AgentTurn } from "@/lib/agent/agent";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const agentSchema = z
  .object({
    messages: z.custom<AgentTurn[]>().optional(), // route checks Array.isArray itself
    model: z.custom<string>().optional(),
  })
  .passthrough();

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    // Kaisha's tools read store revenue/AOV/top-products, so a commerce-blind
    // role (crm) must not reach it — mirrors the playbook route's gate, which was
    // patched for exactly this leak. Same commerce-visibility source of truth.
    if (!canSeeCommerce(user.role, await getRoleAccess())) {
      return NextResponse.json({ error: "Not available for your role." }, { status: 403 });
    }
    // Every turn is a multi-step tool-calling model loop — the most expensive AI
    // surface — so cap it per user like the other AI routes.
    const limited = await aiRateLimit(user.id, "agent", 30);
    if (limited) return limited;

    const parsed = await parseBody(req, agentSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const history = Array.isArray(b.messages) ? b.messages : [];
    const result = await runAgent(history, { model: b.model, role: user.role as Role });
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err, { tag: "[agent] failed:", message: "agent failed" });
  }
}
