/** settings/ai.ts — AI provider/model resolution. Reads via ./core only. */
import { clean, getCredentials } from "./core";

/** Default AI Gateway model id (creator/model form) when the Vercel provider is selected.
 * Gemini Flash is fast, cheap and runs on the AI Gateway free tier — premium models
 * (Claude / GPT-5) need paid gateway credits and otherwise error out, which silently
 * drops every AI feature back to its rules fallback. Override per-deploy in Super Admin → AI. */
export const DEFAULT_GATEWAY_MODEL = "google/gemini-2.5-flash";

/** Gateway models must be provider-qualified ("creator/model", e.g. "openai/gpt-5.5").
 * If the stored value isn't (a typo, an Anthropic-direct id, or empty), fall back to the
 * default so generation never fails on a bad model id. */
export function resolveGatewayModel(stored?: string | null): string {
  const m = stored?.trim();
  return m && m.includes("/") ? m : DEFAULT_GATEWAY_MODEL;
}

/** Fallback AI model when neither the DB nor AI_SUMMARY_MODEL env is set. */
export const DEFAULT_AI_MODEL = "claude-haiku-4-5-20251001";

/** True when AI Gateway auth is available without a stored key: a pulled OIDC token or running on Vercel. */
export function gatewayEnvAvailable(): boolean {
  // Off Vercel there is no ambient gateway identity — a key is the only way in.
  return Boolean(clean(process.env.AI_GATEWAY_API_KEY));
}

/** Whether AI summaries can run, given the selected provider. */
export async function isAiConfigured(): Promise<boolean> {
  const c = await getCredentials();
  // Configured if ANY backend is available, regardless of the selected provider —
  // runModel falls back to whichever is actually usable.
  return Boolean(c.anthropicApiKey) || Boolean(c.aiGatewayApiKey) || gatewayEnvAvailable();
}
