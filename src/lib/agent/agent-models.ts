/**
 * Client-safe list of models Kaisha can run through the Vercel AI Gateway. Ids
 * are provider-qualified ("creator/model"). The server validates a requested
 * model against this list before use and falls back to the workspace default if
 * it isn't allowed. Edit this list to change what the picker offers.
 */
export interface AgentModelOption {
  id: string;
  label: string;
  hint?: string;
}

export const AGENT_MODELS: AgentModelOption[] = [
  { id: "google/gemini-2.5-flash", label: "Gemini 2.5 Flash", hint: "Fast · default" },
  { id: "google/gemini-2.5-pro", label: "Gemini 2.5 Pro", hint: "Deeper reasoning" },
  { id: "anthropic/claude-sonnet-4.5", label: "Claude Sonnet 4.5", hint: "Balanced, strong writing" },
  { id: "openai/gpt-5.1", label: "GPT-5.1", hint: "OpenAI" },
];

export const DEFAULT_AGENT_MODEL = AGENT_MODELS[0].id;

/** True only for a model on the offered list — the gate before we honour a
 * client-requested model (prevents arbitrary/expensive ids). */
export function isAllowedAgentModel(id: string | null | undefined): boolean {
  return typeof id === "string" && AGENT_MODELS.some((m) => m.id === id);
}
