/** settings/newsletters.ts — the Dynamic newsletters plugin's own settings
 * (Super Admin → Plugins → Dynamic newsletters). Reads/writes via ./core only. */
import { readStored, mergeCredentials } from "./core";

export interface DynamicNewsletterSettings {
  /** e.g. https://shop.example.com/products/{handle}; "" = not set. */
  shopLinkPattern: string;
  /** Categories the best-seller fallback may use; [] = every published product. */
  fillCategoryIds: number[];
}

const PATTERN_MAX = 500;
const CATEGORIES_MAX = 50;

/** Positive integers only, first occurrence kept, capped. */
function cleanIds(v: unknown): number[] {
  if (!Array.isArray(v)) return [];
  const out: number[] = [];
  for (const x of v) {
    if (typeof x === "number" && Number.isInteger(x) && x > 0 && !out.includes(x)) out.push(x);
    if (out.length >= CATEGORIES_MAX) break;
  }
  return out;
}

export async function getDynamicNewsletterSettings(): Promise<DynamicNewsletterSettings> {
  const s = await readStored();
  return {
    shopLinkPattern: typeof s.dnShopLinkPattern === "string" ? s.dnShopLinkPattern : "",
    fillCategoryIds: cleanIds(s.dnFillCategoryIds),
  };
}

/** Writes only the fields the patch names; returns the resolved settings.
 * The pattern is trimmed but not validated here — the config API validates it
 * (validateShopLinkPattern) so the admin gets a message instead of a silent drop. */
export async function saveDynamicNewsletterSettings(
  patch: Partial<DynamicNewsletterSettings>,
): Promise<DynamicNewsletterSettings> {
  const set: Record<string, unknown> = {};
  if (patch.shopLinkPattern !== undefined) set.dnShopLinkPattern = String(patch.shopLinkPattern).trim().slice(0, PATTERN_MAX);
  if (patch.fillCategoryIds !== undefined) set.dnFillCategoryIds = cleanIds(patch.fillCategoryIds);
  if (Object.keys(set).length) await mergeCredentials(set);
  return getDynamicNewsletterSettings();
}
