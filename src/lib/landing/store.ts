/**
 * Landing-pages CRUD + lifecycle (landing-pages plugin). Routes stay thin.
 * `doc` is the GrapesJS project JSON (re-edit source); `html`+`css` are what
 * /p/{slug} serves. Slugs are unique per project.
 */
import { and, desc, eq, ne } from "drizzle-orm";
import { getClient, getDb } from "@/db";
import { landingPages, landingSubmissions, type LandingPage, type LandingSubmission } from "@/db/schema";
import {
  SLUG_RE,
  normalizeSlug,
  DEFAULT_FORM_CONFIG,
  type LandingStatus,
  type LandingSeo,
  type LandingFormConfig,
} from "@/lib/landing/types";

export class SlugError extends Error {
  status = 400;
  constructor(message: string) {
    super(message);
    this.name = "SlugError";
  }
}

export async function listLandingPages(): Promise<LandingPage[]> {
  const db = await getDb();
  return db.select().from(landingPages).orderBy(desc(landingPages.updatedAt));
}

export async function getLandingPage(id: number): Promise<LandingPage | null> {
  const db = await getDb();
  const [row] = await db.select().from(landingPages).where(eq(landingPages.id, id)).limit(1);
  return row ?? null;
}

/** Published page by slug — the only lookup the public /p/[slug] route needs. */
export async function getPublishedBySlug(slug: string): Promise<LandingPage | null> {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(landingPages)
    .where(and(eq(landingPages.slug, slug), eq(landingPages.status, "published")))
    .limit(1);
  return row ?? null;
}

/** Validate + ensure a slug is free (excluding `exceptId` on rename). Throws SlugError. */
async function ensureSlug(slug: string, exceptId?: number): Promise<string> {
  const s = normalizeSlug(slug);
  if (!SLUG_RE.test(s)) throw new SlugError("Use a URL slug of lowercase letters, numbers and hyphens.");
  const db = await getDb();
  const clash = await db
    .select({ id: landingPages.id })
    .from(landingPages)
    .where(exceptId ? and(eq(landingPages.slug, s), ne(landingPages.id, exceptId)) : eq(landingPages.slug, s))
    .limit(1);
  if (clash.length) throw new SlugError(`The URL “/p/${s}” is already taken — choose another.`);
  return s;
}

export interface CreateLandingInput {
  name: string;
  slug?: string;
  html?: string;
  css?: string;
  doc?: unknown;
  seo?: LandingSeo | null;
  form?: LandingFormConfig | null;
}

export async function createLandingPage(input: CreateLandingInput, userId: number): Promise<number> {
  const name = input.name.trim() || "Untitled page";
  const slug = await ensureSlug(input.slug?.trim() || name);
  const db = await getDb();
  const [row] = await db
    .insert(landingPages)
    .values({
      name,
      slug,
      html: input.html ?? "",
      css: input.css ?? "",
      doc: (input.doc ?? null) as LandingPage["doc"],
      seo: input.seo ?? null,
      form: input.form ?? DEFAULT_FORM_CONFIG,
      createdBy: userId,
    })
    .returning({ id: landingPages.id });
  return row!.id;
}

export type LandingPatch = Partial<{
  name: string;
  slug: string;
  html: string;
  css: string;
  doc: unknown;
  seo: LandingSeo | null;
  form: LandingFormConfig | null;
}>;

export async function updateLandingPage(id: number, patch: LandingPatch): Promise<void> {
  const db = await getDb();
  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (patch.name !== undefined) set.name = patch.name.trim() || "Untitled page";
  if (patch.slug !== undefined) set.slug = await ensureSlug(patch.slug, id);
  if (patch.html !== undefined) set.html = patch.html;
  if (patch.css !== undefined) set.css = patch.css;
  if (patch.doc !== undefined) set.doc = patch.doc;
  if (patch.seo !== undefined) set.seo = patch.seo;
  if (patch.form !== undefined) set.form = patch.form;
  await db.update(landingPages).set(set).where(eq(landingPages.id, id));
}

export async function setLandingStatus(id: number, status: LandingStatus): Promise<void> {
  const db = await getDb();
  await db
    .update(landingPages)
    .set({ status, publishedAt: status === "published" ? new Date() : undefined, updatedAt: new Date() })
    .where(eq(landingPages.id, id));
}

export async function duplicateLandingPage(id: number, userId: number): Promise<number | null> {
  const src = await getLandingPage(id);
  if (!src) return null;
  return createLandingPage(
    {
      name: `${src.name} (copy)`,
      slug: `${src.slug}-copy`,
      html: src.html,
      css: src.css,
      doc: src.doc,
      seo: src.seo,
      form: src.form,
    },
    userId,
  );
}

/** Delete the page but KEEP its submissions — consent records outlive pages. */
export async function deleteLandingPage(id: number): Promise<void> {
  const db = await getDb();
  await db.delete(landingPages).where(eq(landingPages.id, id));
}

/** Cheap view counter — fire-and-forget from the public page (in `after()`). */
export async function incrementView(id: number): Promise<void> {
  await getClient().query(`UPDATE landing_pages SET view_count = view_count + 1 WHERE id = $1`, [id]);
}

export async function incrementSubmissions(id: number): Promise<void> {
  await getClient().query(`UPDATE landing_pages SET submission_count = submission_count + 1, updated_at = now() WHERE id = $1`, [id]);
}

export async function listSubmissions(pageId: number, limit = 200): Promise<LandingSubmission[]> {
  const db = await getDb();
  return db
    .select()
    .from(landingSubmissions)
    .where(eq(landingSubmissions.pageId, pageId))
    .orderBy(desc(landingSubmissions.createdAt))
    .limit(limit);
}

export interface LandingKpis {
  published: number;
  totalViews: number;
  totalSubmissions: number;
}

export async function landingKpis(): Promise<LandingKpis> {
  const { rows } = await getClient().query<LandingKpis>(
    `SELECT count(*) FILTER (WHERE status = 'published')::int AS published,
            coalesce(sum(view_count),0)::int AS "totalViews",
            coalesce(sum(submission_count),0)::int AS "totalSubmissions"
       FROM landing_pages`,
  );
  return rows[0] ?? { published: 0, totalViews: 0, totalSubmissions: 0 };
}

/** Conversion rate for one page (submissions / views), null when no views. */
export function conversionRate(p: Pick<LandingPage, "viewCount" | "submissionCount">): number | null {
  return p.viewCount > 0 ? p.submissionCount / p.viewCount : null;
}
