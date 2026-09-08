/**
 * The in-page contents list.
 *
 * Cheap only because heading ids are authored data rather than something derived
 * from prose — there is no markdown AST here to walk, and no slugifier that
 * could silently change an anchor when a heading is reworded and break every
 * link pointing at it.
 */
import type { HelpBlock } from "./types";

export interface TocEntry {
  id: string;
  text: string;
}

export function tocFor(body: HelpBlock[]): TocEntry[] {
  const out: TocEntry[] = [];
  for (const b of body) if (b.t === "h") out.push({ id: b.id, text: b.text });
  return out;
}

/** Below this a contents list is more clutter than navigation. */
export const TOC_MIN = 3;
