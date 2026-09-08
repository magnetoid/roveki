import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { getClient } from "@/db";
import { getPageHelp } from "@/lib/page-help";
import { aiComplete } from "@/lib/crm/ai-summary";
import { aiRateLimit } from "@/lib/net/ai-rate";
import { brandContext } from "@/lib/brand";
import { isAiConfigured } from "@/lib/settings";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** A few cheap, page-relevant live numbers to ground the AI explanation. */
async function pageNumbers(path: string, canSeePipeline: boolean): Promise<{ label: string; value: string }[]> {
  const c = getClient();
  try {
    if (path.startsWith("/contacts") || path.startsWith("/companies")) {
      const { rows } = await c.query<{ n: number }>(`select count(*)::int as n from customer_metrics`);
      return [{ label: "Contacts", value: String(rows[0]?.n ?? 0) }];
    }
    // Pipeline figures are sales+, like every other deal surface — a `support`
    // seat is refused /deals, /pipeline and /api/deals, so it must not learn the
    // open-deal count by asking for help about a page it cannot open.
    if (canSeePipeline && (path.startsWith("/deals") || path.startsWith("/pipeline"))) {
      const { rows } = await c.query<{ n: number }>(
        // Terminal stages in the deal vocabulary are 'converted' and 'lost' (no 'won').
        `select count(*)::int as n from deals where stage not in ('converted','lost')`,
      );
      return [{ label: "Open deals", value: String(rows[0]?.n ?? 0) }];
    }
    if (path.startsWith("/notes")) {
      const { rows } = await c.query<{ n: number }>(`select count(*)::int as n from notes`);
      return [{ label: "Notes", value: String(rows[0]?.n ?? 0) }];
    }
  } catch {
    /* best-effort — numbers are optional */
  }
  return [];
}

// Pure laxness mirror of the old cast — the route typeof-guards each field.
const helpSchema = z
  .object({
    path: z.unknown().optional(), // route typeof-guards + `.startsWith("/")`
    content: z.unknown().optional(), // route typeof-guards then slices
  })
  .passthrough();

/** On-demand "About this page" AI explanation + a couple of live numbers. */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const parsed = await parseBody(req, helpSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const path = typeof b.path === "string" && b.path.startsWith("/") ? b.path : "/";
    // A text snapshot of what's actually rendered on the user's screen (captured
    // client-side), bounded to keep the prompt cheap. This is what makes the
    // explanation reflect the real, current numbers rather than a generic blurb.
    const snapshot = typeof b.content === "string" ? b.content.replace(/\n{3,}/g, "\n\n").trim().slice(0, 8000) : "";
    const help = getPageHelp(path);
    const numbers = await pageNumbers(path, atLeastRole(user.role, "sales"));

    if (!(await isAiConfigured())) {
      // Graceful-off: no AI key → return the fixed summary as the explanation.
      return NextResponse.json({ ai: false, text: help.summary, numbers });
    }
    // Metered only when a model call will actually run (the fallback above is free).
    const limited = await aiRateLimit(user.id, "page-help", 20);
    if (limited) return limited;

    const brand = await brandContext();
    const numbersLine = numbers.length
      ? `Cross-checked live totals: ${numbers.map((n) => `${n.label} ${n.value}`).join(", ")}.`
      : "";
    const system =
      "You explain one screen of a CRM to the person looking at it — an extensive but friendly, practical walkthrough. " +
      "You are given a text snapshot of exactly what is on their screen right now, including the real numbers. Ground every " +
      "observation in that snapshot: read the actual figures back, name the sections and tables that are present, and say what " +
      "they mean for this business. Structure it with short paragraphs and simple '- ' bullet lines. Never invent data that " +
      "isn't in the snapshot. No preamble, no sign-off.";
    const prompt = [
      brand,
      `The user is on the "${help.title}" page (${path}) of this CRM.`,
      `What the page is for: ${help.summary}`,
      `How it's used: ${help.howTo.join("; ")}`,
      numbersLine,
      "",
      "=== LIVE PAGE SNAPSHOT (what is on their screen right now) ===",
      snapshot || "(snapshot unavailable — explain the page from its purpose above)",
      "=== END SNAPSHOT ===",
      "",
      'Write an extensive "About this page" for them: (1) one line on what this screen shows; (2) a walkthrough of the key ' +
        "numbers and sections that actually appear above — read the real figures back and interpret each; (3) what is notable or " +
        "worth acting on given these specific numbers; (4) 2–4 concrete next steps. Be specific to the snapshot, not generic.",
    ].join("\n");

    const { text } = await aiComplete(prompt, system, { maxTokens: 1100 });
    return NextResponse.json({ ai: true, text: text.trim() || help.summary, numbers });
  } catch (err) {
    return handleApiError(err, { tag: "[api/page-help] failed:" });
  }
}
