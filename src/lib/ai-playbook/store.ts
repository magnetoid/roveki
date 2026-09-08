/** Read/write cached Kaisha Playbook advice, and the top-level orchestration the
 * API calls: resolve the page context, return fresh cache when available, else
 * gather numbers + generate + persist. */
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { playbookAdvice } from "@/db/schema";
import { isAiConfigured } from "@/lib/settings";
import { resolvePageContext } from "./context";
import { generateAdvice } from "./generate";
import { PLAYBOOK_STALE_MS, type PlaybookResponse, type PlaybookItem } from "./types";

async function readCache(pageKey: string) {
  const db = await getDb();
  const [row] = await db.select().from(playbookAdvice).where(eq(playbookAdvice.pageKey, pageKey)).limit(1);
  return row ?? null;
}

async function writeCache(pageKey: string, headline: string, items: PlaybookItem[], model: string) {
  const db = await getDb();
  const value = { pageKey, headline, items, model, createdAt: new Date() };
  await db
    .insert(playbookAdvice)
    .values(value)
    .onConflictDoUpdate({ target: playbookAdvice.pageKey, set: { headline, items, model, createdAt: new Date() } });
}

/**
 * Build the drawer payload for a route. Always returns chips (the live numbers).
 * When `refresh` is false, fresh cache (< stale window) is returned as-is; stale
 * or missing cache triggers a generation. When AI isn't configured, returns the
 * numbers with `configured: false` and no items.
 */
export async function getPlaybook(path: string, opts: { refresh?: boolean } = {}): Promise<PlaybookResponse> {
  const def = resolvePageContext(path);
  const configured = await isAiConfigured();

  // Numbers are cheap and always shown, even when AI is off.
  const ctx = await def.gather();

  const base = {
    pageKey: def.key,
    label: def.label,
    chips: ctx.chips,
  };

  if (!configured) {
    return { ...base, configured: false, headline: "", items: [], model: null, createdAt: null, stale: false };
  }

  const cached = await readCache(def.key);
  const ageMs = cached?.createdAt ? Date.now() - new Date(cached.createdAt).getTime() : Infinity;
  const fresh = cached && ageMs < PLAYBOOK_STALE_MS;

  if (cached && fresh && !opts.refresh) {
    return {
      ...base,
      configured: true,
      headline: cached.headline ?? "",
      items: cached.items ?? [],
      model: cached.model,
      createdAt: cached.createdAt ? new Date(cached.createdAt).toISOString() : null,
      stale: false,
    };
  }

  // Generate. If it fails, fall back to any cached advice we have (even if stale)
  // so the drawer still shows something useful.
  try {
    const { advice, model } = await generateAdvice(def, ctx);
    await writeCache(def.key, advice.headline, advice.items, model);
    return {
      ...base,
      configured: true,
      headline: advice.headline,
      items: advice.items,
      model,
      createdAt: new Date().toISOString(),
      stale: false,
    };
  } catch (err) {
    if (cached) {
      return {
        ...base,
        configured: true,
        headline: cached.headline ?? "",
        items: cached.items ?? [],
        model: cached.model,
        createdAt: cached.createdAt ? new Date(cached.createdAt).toISOString() : null,
        stale: true,
      };
    }
    throw err;
  }
}
