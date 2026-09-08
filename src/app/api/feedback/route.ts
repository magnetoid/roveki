import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { put } from "@vercel/blob";
import { getDb } from "@/db";
import { feedback, users } from "@/db/schema";
import { requireUser, requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { notifySafe } from "@/lib/messaging/notify";
import { listUsers } from "@/lib/auth/users";
import { blobConfigured } from "@/lib/compliance/documents";
import { audit } from "@/lib/audit";
import type { FeedbackContext } from "@/lib/feedback/types";

export const dynamic = "force-dynamic";

/**
 * Move a base64 screenshot data-URL into Vercel Blob and return its URL, so the
 * (up to ~2 MB) image doesn't bloat the Postgres row. Public access = an
 * unguessable random URL, fine for a low-volume internal tool. Returns the
 * original data-URL unchanged if Blob isn't configured or the upload fails
 * (graceful-off — the report is never lost).
 */
async function storeScreenshot(dataUrl: string): Promise<string> {
  if (!blobConfigured()) return dataUrl;
  const m = dataUrl.match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
  if (!m) return dataUrl;
  const [, contentType, b64] = m;
  const ext = contentType.split("/")[1]?.split("+")[0] || "jpg";
  try {
    const { url } = await put(`feedback/${randomUUID()}.${ext}`, Buffer.from(b64, "base64"), {
      access: "public",
      contentType,
      token: process.env.BLOB_READ_WRITE_TOKEN,
    });
    return url;
  } catch (err) {
    console.error("[feedback] screenshot blob upload failed, keeping inline:", err);
    return dataUrl;
  }
}

const TYPES = ["bug", "issue", "recommendation"] as const;
const PRIORITIES = ["low", "normal", "high", "urgent"] as const;

// Laxness mirror — the route allowlists/coerces/typeof-guards every field itself.
const createSchema = z
  .object({
    type: z.unknown().optional(), // route allowlists against TYPES, defaults "issue"
    priority: z.unknown().optional(), // route allowlists against PRIORITIES, defaults "normal"
    body: z.unknown().optional(), // route coerces via String(b.body ?? "") and 400s when blank
    page: z.unknown().optional(), // route typeof-guards
    logs: z.unknown().optional(), // route typeof-guards
    screenshot: z.unknown().optional(), // route typeof- + prefix-guards
    context: z.unknown().optional(), // sanitizeContext whitelists it
  })
  .passthrough();

/** Whitelist + cap the client-supplied context; `role` is set server-side (never
 * trusted from the client). Keeps the jsonb blob small and predictable. */
function sanitizeContext(raw: unknown, role: string): FeedbackContext {
  const c = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === "string" && v ? v.slice(0, max) : undefined);
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  const wh = (v: unknown) => {
    const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
    const w = num(o.w);
    const h = num(o.h);
    return w !== undefined && h !== undefined ? { w, h } : undefined;
  };
  return {
    url: str(c.url, 500),
    referrer: str(c.referrer, 500),
    appVersion: str(c.appVersion, 100),
    viewport: wh(c.viewport),
    screen: wh(c.screen),
    dpr: num(c.dpr),
    theme: str(c.theme, 20),
    language: str(c.language, 40),
    timezone: str(c.timezone, 60),
    platform: str(c.platform, 80),
    online: typeof c.online === "boolean" ? c.online : undefined,
    role,
    reportedAt: str(c.reportedAt, 40),
  };
}

/** Any signed-in user files feedback; admins get a bell notification. */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const parsed = await parseBody(req, createSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const body = String(b.body ?? "").trim();
    if (!body) return NextResponse.json({ error: "Describe the feedback first." }, { status: 400 });
    const type = TYPES.includes(b.type as (typeof TYPES)[number]) ? String(b.type) : "issue";
    const priority = PRIORITIES.includes(b.priority as (typeof PRIORITIES)[number]) ? String(b.priority) : "normal";
    const rawShot = typeof b.screenshot === "string" && b.screenshot.startsWith("data:image/") ? b.screenshot.slice(0, 2_000_000) : null;
    const screenshot = rawShot ? await storeScreenshot(rawShot) : null;

    const db = await getDb();
    const [created] = await db
      .insert(feedback)
      .values({
        userId: user.id,
        type,
        priority,
        body: body.slice(0, 5000),
        page: typeof b.page === "string" ? b.page.slice(0, 300) : null,
        userAgent: req.headers.get("user-agent")?.slice(0, 300) ?? null,
        logs: typeof b.logs === "string" && b.logs.trim() ? b.logs.slice(-8000) : null,
        screenshot,
        context: sanitizeContext(b.context, user.role),
      })
      .returning({ id: feedback.id });

    // Tell the admins (bell + staff push) so reports don't sit unseen.
    const admins = (await listUsers()).filter((u) => u.active && u.role === "admin").map((u) => u.id);
    const urgent = priority === "urgent" || priority === "high";
    await notifySafe(admins, {
      type: "feedback",
      title: `${urgent ? `[${priority.toUpperCase()}] ` : ""}New ${type} feedback from ${user.name ?? user.email}`,
      body: body.slice(0, 140),
      href: "/admin/feedback",
    });
    await audit({ userId: user.id, action: "feedback.create", entity: "feedback", entityId: created.id, detail: { type, priority } });
    return NextResponse.json({ ok: true, id: created.id });
  } catch (err) {
    return handleApiError(err, { tag: "[api/feedback] create failed:" });
  }
}

/** Admin list, newest first (screenshots included — admin-only payload). */
export async function GET() {
  try {
    await requireRole(...ROLE_SETS.adminOnly);
    const db = await getDb();
    const rows = await db
      .select({
        id: feedback.id,
        type: feedback.type,
        priority: feedback.priority,
        body: feedback.body,
        page: feedback.page,
        userAgent: feedback.userAgent,
        logs: feedback.logs,
        screenshot: feedback.screenshot,
        context: feedback.context,
        status: feedback.status,
        adminNote: feedback.adminNote,
        createdAt: feedback.createdAt,
        reporter: users.name,
        reporterEmail: users.email,
      })
      .from(feedback)
      .leftJoin(users, eq(users.id, feedback.userId))
      .orderBy(desc(feedback.createdAt))
      .limit(200);
    return NextResponse.json({ feedback: rows });
  } catch (err) {
    return handleApiError(err, { tag: "[api/feedback] list failed:" });
  }
}
