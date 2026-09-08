/** Turn a page context's numbers into grounded Kaisha Playbook answers. Uses the
 * configured AI backend (Settings → AI APIs) via aiComplete; strictly grounded in
 * the numbers provided — no invented figures. */
import { aiComplete, extractJson } from "@/lib/crm/ai-summary";
import { brandContext } from "@/lib/brand";
import type { PageContextDef, PageContextResult } from "./context";
import type { PlaybookAdviceData, PlaybookItem } from "./types";

const PRIORITIES = new Set(["high", "medium", "low"]);

async function system(focus: string): Promise<string> {
  return [
    // MUST stay awaited: brandContext() is async, and an unawaited Promise
    // stringifies to "[object Promise]" through .join() — silently dropping the
    // brand voice AND the configured guardrails, with no type or runtime error.
    await brandContext(),
    "You are Kaisha, an AI sales & marketing advisor inside this CRM for a UK B2B distributor of professional skincare & aesthetics products to clinics.",
    `Focus for THIS view: ${focus}`,
    "You are given the current numbers for this page. Produce a short set of specific, actionable answers a salesperson or manager can act on today.",
    "Ground EVERY recommendation in the numbers provided — cite the figure in the `metric` field. Never invent orders, customers, products or figures. If the data is thin, say what to look at instead of guessing.",
    // The basis is per FIELD, not global. Store revenue and AOV come from
    // woo_orders.total, which is Woo's inc-VAT grand total; deal values are
    // ex-VAT. Every key carries its own suffix. Saying "money is ex-VAT" here
    // while handing over inc-VAT figures under *_ex_vat keys made the model
    // state, and compute on, numbers 20% too high — a £600k inc-VAT quarter
    // reasoned about as £600k ex-VAT supports a £40k overstatement of margin.
    "Money is GBP. Each figure's VAT basis is in its key name: `_inc_vat` includes VAT, `_ex_vat` excludes it. Never compare or combine the two without saying so. Be concrete and commercial. No fluff, no generic marketing platitudes.",
    'Respond with STRICT JSON only: {"headline": string (one sentence summarising the biggest opportunity), "items": [{"title": string (short), "detail": string (1-2 sentences, concrete action), "metric": string (the number it is based on), "priority": "high"|"medium"|"low"}]}. Return 3 to 5 items, most important first.',
  ].join("\n\n");
}

function coerce(raw: string): PlaybookAdviceData {
  const obj = JSON.parse(extractJson(raw)) as { headline?: unknown; items?: unknown };
  const items: PlaybookItem[] = Array.isArray(obj.items)
    ? obj.items
        .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
        .slice(0, 6)
        .map((x) => ({
          title: String(x.title ?? "").trim(),
          detail: String(x.detail ?? "").trim(),
          metric: x.metric != null ? String(x.metric).trim() : undefined,
          priority: PRIORITIES.has(String(x.priority)) ? (String(x.priority) as PlaybookItem["priority"]) : undefined,
        }))
        .filter((x) => x.title && x.detail)
    : [];
  return {
    headline: typeof obj.headline === "string" ? obj.headline.trim() : "",
    items,
  };
}

/** Generate advice for one page context. Throws if the model returns nothing
 * usable (caller decides how to surface it). */
export async function generateAdvice(
  def: PageContextDef,
  ctx: PageContextResult,
): Promise<{ advice: PlaybookAdviceData; model: string }> {
  const prompt = [
    `Page: ${def.label}.`,
    "Current numbers (use ONLY these):",
    JSON.stringify(ctx.data, null, 2),
  ].join("\n\n");
  const { text, model } = await aiComplete(prompt, await system(def.focus), { maxTokens: 900 });
  const advice = coerce(text);
  if (!advice.items.length) throw new Error("The model returned no usable advice.");
  return { advice, model };
}
