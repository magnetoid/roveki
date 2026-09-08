/**
 * AI copy assist for the campaign wizard — subject-line ideas and a first
 * body draft, in the brand voice. Mirrors the automation generator's strict
 * contract: JSON-only replies, defensive pure parsers, graceful errors. The
 * AI never sends anything — output lands in the draft for a human to edit.
 */
import { aiComplete, extractJson } from "@/lib/crm/ai-summary";
import { brandContext } from "@/lib/brand";
import { wrap } from "@/lib/campaigns/starters";

export type SubjectMode = "fresh" | "ab" | "resend";

/** Parse `{"subjects": string[]}` — trims, dedupes (case-insensitive, and
 * against the current subject), caps 5 ideas × 80 chars. Throws a friendly
 * error when the reply is unusable. */
export function parseSubjectIdeas(text: string, currentSubject?: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJson(text));
  } catch {
    throw new Error("The AI reply wasn't valid JSON — try again.");
  }
  const raw = (parsed as { subjects?: unknown }).subjects;
  if (!Array.isArray(raw)) throw new Error("The AI reply had no subject ideas — try again.");
  const seen = new Set<string>();
  if (currentSubject?.trim()) seen.add(currentSubject.trim().toLowerCase());
  const out: string[] = [];
  for (const s of raw) {
    if (typeof s !== "string") continue;
    const t = s.trim().slice(0, 80);
    const key = t.toLowerCase();
    if (!t || seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length >= 5) break;
  }
  if (!out.length) throw new Error("No usable subject ideas came back — try again.");
  return out;
}

/** Parse `{"subject", "paragraphs": string[], "cta"?: {label}}` into simple
 * inline-styled HTML (starters' wrap style, so the designer legacy-imports it
 * cleanly). Strips scripts/event handlers defensively. */
export function parseDraftedBody(text: string): { subject: string; html: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJson(text));
  } catch {
    throw new Error("The AI reply wasn't valid JSON — try again.");
  }
  const r = parsed as { subject?: unknown; paragraphs?: unknown; cta?: { label?: unknown } };
  const subject = typeof r.subject === "string" ? r.subject.trim().slice(0, 120) : "";
  const paragraphs = Array.isArray(r.paragraphs)
    ? r.paragraphs.filter((p): p is string => typeof p === "string" && p.trim().length > 0).slice(0, 8)
    : [];
  if (!subject || !paragraphs.length) throw new Error("The AI draft was incomplete — try again.");

  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\{\{/g, "{").replace(/\}\}/g, "}");
  const ctaLabel = typeof r.cta?.label === "string" ? r.cta.label.trim().slice(0, 60) : null;
  const inner =
    paragraphs.map((p) => `<p>${esc(p)}</p>`).join("") +
    (ctaLabel
      ? `<p style="text-align:center;margin:28px 0;"><a href="https://" style="background:#111827;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;display:inline-block;font-weight:600;">${esc(ctaLabel)}</a></p>`
      : "");
  // Belt-and-braces: the input is escaped text, but strip any script/on* that
  // could sneak through a future format change.
  const html = wrap(inner).replace(/<script[\s\S]*?<\/script>/gi, "").replace(/\son\w+="[^"]*"/gi, "");
  return { subject, html };
}

const SUBJECT_SYSTEM = [
  "You write email subject lines for a UK B2B skincare/aesthetics distributor (customers are clinics and professionals).",
  'Respond with STRICT minified JSON ONLY: {"subjects": string[]} — exactly 5 ideas, each under 60 characters.',
  "Vary the angles: benefit-led, curiosity, urgency (honest, no fake scarcity), personal, plain-spoken.",
  "Merge tags allowed: {first_name}, {company}. Never invent discounts, prices or product claims.",
].join("\n");

export async function suggestSubjects(input: {
  campaignName: string;
  currentSubject?: string;
  audienceName?: string;
  bodyText?: string;
  mode: SubjectMode;
}): Promise<string[]> {
  const brand = await brandContext();
  const prompt = [
    brand,
    `Campaign: ${input.campaignName}`,
    input.audienceName ? `Audience: ${input.audienceName}` : "",
    input.bodyText ? `Email content (plain text, first 500 chars): ${input.bodyText.slice(0, 500)}` : "",
    input.currentSubject ? `Current subject A: ${input.currentSubject}` : "",
    input.mode === "ab"
      ? "Task: propose B-test subjects that take a DIFFERENT angle from subject A."
      : input.mode === "resend"
        ? "Task: this is a RESEND to people who didn't open the original — propose clearly different angles from the original subject so it earns a second look."
        : "Task: propose subject lines for this campaign.",
  ]
    .filter(Boolean)
    .join("\n\n");
  const { text } = await aiComplete(prompt, SUBJECT_SYSTEM, { maxTokens: 400 });
  return parseSubjectIdeas(text, input.currentSubject);
}

const BODY_SYSTEM = [
  "You draft a marketing email for a UK B2B skincare/aesthetics distributor (customers are clinics and professionals; GBP).",
  'Respond with STRICT minified JSON ONLY: {"subject": string, "paragraphs": string[], "cta": {"label": string}}.',
  "3-5 short paragraphs, warm and professional, no hype. Personalize with {first_name} where natural.",
  "Never invent discounts, prices, or product claims. The CTA label is 2-5 words.",
].join("\n");

export async function draftEmailBody(input: {
  prompt: string;
  campaignName: string;
  audienceName?: string;
}): Promise<{ subject: string; html: string }> {
  const brand = await brandContext();
  const prompt = [
    brand,
    `Campaign: ${input.campaignName}`,
    input.audienceName ? `Audience: ${input.audienceName}` : "",
    `Brief from the marketer: ${input.prompt.slice(0, 1000)}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  const { text } = await aiComplete(prompt, BODY_SYSTEM, { maxTokens: 1500 });
  return parseDraftedBody(text);
}
