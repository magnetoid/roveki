/**
 * AI customer summary + next-best-action (§22). Generated on demand and cached
 * in customer_ai_summary. Two backends (Settings → AI APIs): Anthropic direct
 * (ANTHROPIC_API_KEY) or the Vercel AI Gateway (OIDC / AI_GATEWAY_API_KEY).
 * Grounded strictly in profile data.
 */
import { generateText, createGateway } from "ai";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { customerAiSummary } from "@/db/schema";
import { toNumber } from "@/lib/format";
import {
  getCredentials,
  isAiConfigured,
  gatewayEnvAvailable,
  resolveGatewayModel,
  DEFAULT_AI_MODEL,
} from "@/lib/settings";
import { brandContext } from "@/lib/brand";
import { isStoreOn } from "@/lib/plugins";
import type { CustomerProfile } from "./customer-profile";

/** True when summaries can run with the selected provider (Settings → AI APIs). */
export async function aiConfigured(): Promise<boolean> {
  return isAiConfigured();
}

export interface AiSummary {
  summary: string;
  nextAction: string;
  model: string | null;
  createdAt: Date | null;
}

export async function getSavedSummary(customerKey: string): Promise<AiSummary | null> {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(customerAiSummary)
    .where(eq(customerAiSummary.customerKey, customerKey))
    .limit(1);
  if (!row) return null;
  return {
    summary: row.summary ?? "",
    nextAction: row.nextAction ?? "",
    model: row.model,
    createdAt: row.createdAt,
  };
}

function buildContext(p: CustomerProfile, tags: string[], storeOn: boolean): string {
  const s = p.summary;
  const name = `${s.firstName ?? ""} ${s.lastName ?? ""}`.trim() || s.email || s.customerKey;
  const topProducts = p.products
    .slice(0, 6)
    .map((x) => `${x.productName ?? "#" + x.productId}${x.brand ? ` (${x.brand})` : ""} ×${x.timesPurchased ?? 0}`)
    .join(", ");
  const overdueProducts = p.products
    .filter((x) => x.dueStatus === "overdue")
    .slice(0, 6)
    .map((x) => x.productName ?? `#${x.productId}`)
    .join(", ");
  const topBrands = p.brands.slice(0, 4).map((b) => b.brand).join(", ");

  // Everything below `clinic` exists only because of a store; with the store
  // off the model is given who the customer is and nothing about orders.
  const facts: Record<string, unknown> = storeOn
    ? {
        name,
        clinic: p.contact?.company ?? null,
        lifecycle_stage: s.lifecycleStage,
        rfm_segment: s.rfmSegment,
        frequency_band: s.frequencyBand,
        health_score: p.health.score,
        health_status: p.health.status,
        total_spent_ex_vat: toNumber(s.totalSpent),
        paid_orders: s.paidOrdersCount,
        avg_order_value_ex_vat: toNumber(s.aov),
        days_since_last_order: toNumber(s.recencyDays),
        median_reorder_interval_days: toNumber(s.medianInterpurchaseDays),
        reorder_status: s.reorderStatus,
        predicted_next_order: s.predictedNextOrderAt,
        top_brands: topBrands || null,
        top_products: topProducts || null,
        overdue_products: overdueProducts || null,
        manual_tags: tags.length ? tags : null,
      }
    : {
        name,
        clinic: p.contact?.company ?? null,
        manual_tags: tags.length ? tags : null,
      };

  return (
    (storeOn ? "Customer data (currency is GBP, spend is ex-VAT)." : "Customer data.") +
    " Use ONLY these facts:\n\n" +
    JSON.stringify(facts, null, 2)
  );
}

function systemFor(storeOn: boolean): string {
  return [
    "You are a CRM assistant inside Roveki CRM, the CRM of a UK B2B business.",
    "Write a concise summary for a salesperson, then one concrete next-best-action.",
    "Use ONLY the facts provided — never invent orders, products, dates or figures. If a fact is null, omit it.",
    storeOn
      ? "Be specific and commercial (reference the customer's actual products/brands, spend and reorder timing)."
      : "Be specific and practical (reference what the facts say about the customer).",
    'Respond with STRICT JSON only: {"summary": string (2-3 sentences), "nextAction": string (1 sentence, actionable)}.',
  ].join(" ");
}

function parseResponse(text: string): { summary: string; nextAction: string } {
  const match = text.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const obj = JSON.parse(match[0]) as { summary?: string; nextAction?: string };
      if (obj.summary) return { summary: obj.summary, nextAction: obj.nextAction ?? "" };
    } catch {
      /* fall through */
    }
  }
  return { summary: text.trim(), nextAction: "" };
}

/** Call the configured AI backend and return the raw model text + the model id used. */
async function runModel(
  prompt: string,
  system: string,
  opts: { maxTokens?: number } = {},
): Promise<{ text: string; model: string }> {
  const creds = await getCredentials();
  const maxTokens = opts.maxTokens ?? 500;

  // Custom "trainer" instructions + temperature from Settings → AI customization.
  const instructions = creds.aiInstructions?.trim();
  const sys = instructions ? `${system}\n\n${instructions}` : system;
  const tNum = Number(creds.aiTemperature);
  const temperature = Number.isFinite(tNum) && tNum >= 0 && tNum <= 1 ? tNum : 0.3;

  // Prefer the selected provider, but fall back to whichever backend is actually
  // available — so e.g. a configured Vercel gateway works even if the provider
  // toggle was left on Anthropic (and vice-versa).
  const gatewayOk = Boolean(creds.aiGatewayApiKey) || gatewayEnvAvailable();
  const anthropicOk = Boolean(creds.anthropicApiKey);
  const useVercel = creds.aiProvider === "vercel" ? gatewayOk : !anthropicOk && gatewayOk;

  if (useVercel) {
    const model = resolveGatewayModel(creds.aiSummaryModel);
    // With an explicit key, route through a configured gateway; otherwise the plain
    // model string uses the default gateway provider (OIDC token / AI_GATEWAY_API_KEY env).
    const gw = creds.aiGatewayApiKey ? createGateway({ apiKey: creds.aiGatewayApiKey }) : null;
    const result = await generateText({
      model: gw ? gw(model) : model,
      system: sys,
      prompt,
      temperature,
      maxOutputTokens: maxTokens,
    });
    return { text: result.text, model: `vercel:${model}` };
  }

  // Anthropic direct.
  const apiKey = creds.anthropicApiKey;
  if (!apiKey) throw new Error("No AI provider configured — set one in Settings → AI APIs.");
  const model = creds.aiSummaryModel || DEFAULT_AI_MODEL;
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      temperature,
      system: sys,
      messages: [{ role: "user", content: prompt }],
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Anthropic API ${res.status}: ${body.slice(0, 200)}`);
  }
  const data = (await res.json()) as { content?: Array<{ text?: string }> };
  return { text: data.content?.map((c) => c.text ?? "").join("") ?? "", model };
}

type CompleteFn = (
  prompt: string,
  system: string,
  opts?: { maxTokens?: number },
) => Promise<{ text: string; model: string }>;

/**
 * Test seam. `mock.module` from node:test is not available through tsx (see the
 * house convention: __setBlobDelete, __setRecomputeOnEvent), so the indirection
 * lives here — callers keep importing `aiComplete` and a test swaps what it
 * dispatches to. Never call these outside a test.
 */
let completeImpl: CompleteFn = runModel;
export function __setAiComplete(fn: CompleteFn): void {
  completeImpl = fn;
}
export function __resetAiComplete(): void {
  completeImpl = runModel;
}

/** Generic AI completion (used by data enrichment). */
export async function aiComplete(
  prompt: string,
  system: string,
  opts: { maxTokens?: number } = {},
): Promise<{ text: string; model: string }> {
  return completeImpl(prompt, system, opts);
}

/** Pull the JSON object out of a model reply: strips ``` fences, then slices
 * from the first "{" to the last "}" (models love to wrap JSON in prose).
 * Returns the input unchanged when no braces are found — callers should
 * JSON.parse inside a try/catch. Shared by the segment/automation generators. */
export function extractJson(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  return start >= 0 && end > start ? body.slice(start, end + 1) : body;
}

const CHANNEL_GUIDANCE: Record<string, string> = {
  sms: "Keep it under 300 characters, plain text, no markdown or links unless essential.",
  whatsapp: "Keep it brief and conversational, plain text, friendly.",
  email: "Write a short email body of 2-4 sentences, plain text, no subject line.",
};

/** Draft an outbound message to a customer for a channel, grounded in profile data (§10/§22). */
export async function draftMessage(
  p: CustomerProfile,
  opts: { channel: string; tags: string[]; intent?: string },
): Promise<string> {
  const [brand, storeOn] = await Promise.all([brandContext(), isStoreOn()]);
  const system = [
    "You are a sales/support rep at a UK B2B business that uses Roveki CRM.",
    `Draft a warm, concise ${opts.channel} message to this customer.`,
    "Use ONLY the facts provided — never invent orders, products, dates or figures. " +
      (storeOn
        ? "Be specific and commercial (reference their actual products, brands and reorder timing where relevant)."
        : "Be specific and practical (reference what the facts say about them)."),
    CHANNEL_GUIDANCE[opts.channel] ?? "Keep it concise and plain text.",
    "Respond with ONLY the message text — no preamble, no surrounding quotes, no sign-off placeholders.",
    brand,
  ].join(" ");
  const context =
    buildContext(p, opts.tags, storeOn) + (opts.intent ? `\n\nGoal of this message: ${opts.intent}` : "");
  const { text } = await runModel(context, system);
  return text.trim().replace(/^["']|["']$/g, "");
}

/** Transform an existing message draft (rewrite / tone / shorten / expand) with the AI. */
export async function transformMessage(opts: {
  text: string;
  instruction: string;
  channel?: string;
}): Promise<string> {
  const system = [
    "You are a sales/support rep at a UK B2B business that uses Roveki CRM.",
    `You are revising a ${opts.channel ?? "message"} to a customer.`,
    opts.instruction,
    "Keep the original meaning and any specific facts (products, prices, dates). Use British English.",
    CHANNEL_GUIDANCE[opts.channel ?? ""] ?? "Keep it concise and plain text.",
    "Respond with ONLY the revised message text — no preamble, no surrounding quotes, no sign-off placeholders.",
  ].join(" ");
  const { text } = await runModel(opts.text, system);
  return text.trim().replace(/^["']|["']$/g, "");
}

export async function generateSummary(
  p: CustomerProfile,
  opts: { tags: string[]; userId: number },
): Promise<AiSummary> {
  const storeOn = await isStoreOn();
  const { text, model } = await aiComplete(buildContext(p, opts.tags, storeOn), systemFor(storeOn));
  const { summary, nextAction } = parseResponse(text);

  const db = await getDb();
  await db
    .insert(customerAiSummary)
    .values({
      customerKey: p.summary.customerKey,
      summary,
      nextAction,
      model,
      createdBy: opts.userId,
      createdAt: new Date(),
    })
    .onConflictDoUpdate({
      target: customerAiSummary.customerKey,
      set: { summary, nextAction, model, createdBy: opts.userId, createdAt: new Date() },
    });

  return { summary, nextAction, model, createdAt: new Date() };
}
