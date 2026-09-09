/**
 * Brand profile — the company's own story, voice and visual assets
 * (Settings → Brand). The write-up feeds every AI surface that drafts
 * customer-facing copy (message drafts, automation generation, follow-ups),
 * so the model writes in the brand's actual voice instead of a generic one.
 * Photos/logos live in the private Blob store via `brand_assets`.
 */
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { settings } from "@/db/schema";

const KEY = "brand";

/** Default product name when white-label `brandName` is unset. */
export const APP_NAME = "Roveki";

/** Previous product names still accepted when matching external records
 *  (Google Tasks lists created before the rebrand). */
export const APP_NAME_ALIASES = [APP_NAME, "Derma CRM"] as const;

export interface BrandProfile {
  /** Trading name, e.g. "Derma Direct". */
  name?: string;
  tagline?: string;
  website?: string;
  /** The long write-up — who we are, what we sell, to whom. */
  description?: string;
  /** How we sound: warm, clinical, playful… */
  toneOfVoice?: string;
  /** Who we sell to. */
  audience?: string;
  /** What makes us different (USPs, guarantees, certifications). */
  sellingPoints?: string;
  /** Things AI copy must never do/say (claims, discounts, competitors…). */
  guardrails?: string;
  updatedAt?: string;
}

const FIELDS: (keyof Omit<BrandProfile, "updatedAt">)[] = [
  "name",
  "tagline",
  "website",
  "description",
  "toneOfVoice",
  "audience",
  "sellingPoints",
  "guardrails",
];

let cache: BrandProfile | null = null;
let cachedAt = 0;
// Short TTL so a warm serverless instance that cached an empty profile before
// the brand was filled in doesn't keep serving generic AI copy indefinitely.
const CACHE_TTL_MS = 60_000;

export async function getBrandProfile(): Promise<BrandProfile> {
  if (cache && Date.now() - cachedAt < CACHE_TTL_MS) return cache;
  const db = await getDb();
  const [row] = await db.select().from(settings).where(eq(settings.key, KEY)).limit(1);
  cache = (row?.value as BrandProfile) ?? {};
  cachedAt = Date.now();
  return cache;
}

export async function saveBrandProfile(input: Partial<BrandProfile>): Promise<BrandProfile> {
  const current = await getBrandProfile();
  const next: BrandProfile = { ...current };
  for (const f of FIELDS) {
    if (input[f] === undefined) continue;
    const v = String(input[f] ?? "").trim();
    if (v) next[f] = v.slice(0, f === "description" ? 8000 : 2000);
    else delete next[f];
  }
  next.updatedAt = new Date().toISOString();

  const db = await getDb();
  await db
    .insert(settings)
    .values({ key: KEY, value: next, updatedAt: new Date() })
    .onConflictDoUpdate({ target: settings.key, set: { value: next, updatedAt: new Date() } });
  cache = next;
  cachedAt = Date.now();
  return next;
}

/** Compact prompt block for AI copywriting surfaces. Empty string when the
 * profile hasn't been filled in — callers keep their generic fallback. */
export async function brandContext(): Promise<string> {
  const b = await getBrandProfile();
  const lines = [
    b.name ? `Brand: ${b.name}${b.tagline ? ` — ${b.tagline}` : ""}` : null,
    b.description ? `About: ${b.description}` : null,
    b.audience ? `Audience: ${b.audience}` : null,
    b.toneOfVoice ? `Tone of voice: ${b.toneOfVoice}` : null,
    b.sellingPoints ? `Selling points: ${b.sellingPoints}` : null,
    b.guardrails ? `Never: ${b.guardrails}` : null,
  ].filter(Boolean);
  return lines.length ? `BRAND PROFILE (write all copy in this brand's voice):\n${lines.join("\n")}` : "";
}
