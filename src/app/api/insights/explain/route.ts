import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { canSeeCommerce } from "@/lib/roles";
import { aiComplete } from "@/lib/crm/ai-summary";
import { aiRateLimit } from "@/lib/net/ai-rate";
import { getRoleAccess, isAiConfigured } from "@/lib/settings";
import { brandContext } from "@/lib/brand";
import { guardPlugin } from "@/lib/plugins";

export const dynamic = "force-dynamic";

// What each chart shows, so the model reads the numbers in the right frame. The
// keys are the allowlist — an unknown kind is rejected.
const KIND_HINT: Record<string, string> = {
  acquisition: "New first-time customers per month; x is the month (YY-MM), y is the count.",
  products: "Top products by revenue, with units sold, gross margin % and repeat-buyer %.",
  brands: "Revenue by brand (ex-VAT).",
  top_customers: "Highest-spending customers: spend is ex-VAT, orders is their paid order count.",
  crosssell:
    "Cross-sell opportunities: each row is an anchor product → strongly-associated partner, with reach (accounts that buy the anchor but not the partner), estimated latent revenue, lift and attach rate.",
  cohorts:
    "Retention cohort matrix: each row is a join-month cohort, cells are the % of that cohort still ordering N months later.",
  region: "Customer count by country/region.",
  aov: "Distribution (histogram) of average order value across customers.",
  cadence: "Distribution (histogram) of days between repeat orders.",
};

const explainSchema = z
  .object({
    kind: z.unknown().optional(), // route typeof-guards, then KIND_HINT allowlists
    title: z.unknown().optional(), // route typeof-guards + caps itself
    data: z.unknown().optional(), // free-form chart payload, JSON.stringify-capped
  })
  .passthrough();

/** On-demand AI reading of a single chart's current data. The data is the same
 * pre-computed figures rendered on screen; the model only phrases them. */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const off = await guardPlugin("ai-insights");
    if (off) return off;
    // Commerce charts only — align with /insights/narrative and the Analytics page gate.
    if (!canSeeCommerce(user.role, await getRoleAccess())) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    if (!(await isAiConfigured())) {
      return NextResponse.json({ unconfigured: true });
    }
    const limited = await aiRateLimit(user.id, "explain");
    if (limited) return limited;
    const parsed = await parseBody(req, explainSchema);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const kind = typeof body.kind === "string" ? body.kind : "";
    const hint = KIND_HINT[kind];
    if (!hint) return NextResponse.json({ error: "unknown chart" }, { status: 400 });

    // Cap the payload so a large table can't blow up the prompt.
    const dataStr = JSON.stringify(body.data ?? null).slice(0, 4000);
    const title = typeof body.title === "string" ? body.title.slice(0, 120) : kind;

    const brand = await brandContext();
    const system = [
      "You are an analytics assistant for Roveki CRM, a UK B2B distributor of professional skincare & aesthetics to clinics.",
      `You are given the data behind a chart titled "${title}". ${hint}`,
      "In 2-3 short sentences, say what the data actually shows (name the standout figures) and finish with one concrete, commercial action.",
      "Use ONLY the numbers provided — never invent figures, products or dates. Money is GBP; state a basis only if relevant. British English.",
      "Respond with plain prose only — no preamble, no bullet points, no markdown.",
      brand,
    ].join(" ");

    const { text, model } = await aiComplete(`Chart data (use ONLY these):\n${dataStr}`, system, { maxTokens: 320 });
    return NextResponse.json({ text: text.trim(), model });
  } catch (err) {
    return handleApiError(err, { tag: "[api/insights/explain] failed:" });
  }
}
