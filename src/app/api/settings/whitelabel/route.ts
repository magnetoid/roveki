import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole, AuthError } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { setBranding } from "@/lib/settings";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

const whitelabelSchema = z
  .object({
    brandName: z.unknown().optional(),
    brandTagline: z.unknown().optional(),
    brandLogo: z.unknown().optional(),
    brandLogoDark: z.unknown().optional(),
    brandFavicon: z.unknown().optional(),
    brandColor: z.unknown().optional(),
    kaishaAvatar: z.unknown().optional(),
    aiName: z.unknown().optional(),
  })
  .passthrough();

/** An image field is a data:image URL, an https(s) URL, or "" to clear. */
function validImage(v: unknown): v is string {
  return typeof v === "string" && (v === "" || v.startsWith("data:image/") || v.startsWith("https://") || v.startsWith("http://"));
}

/** Admin: set white-label branding (name / logo / favicon / accent colour). */
export async function POST(req: Request) {
  try {
    const admin = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(req, whitelabelSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const patch: {
      brandName?: string;
      brandTagline?: string;
      brandLogo?: string;
      brandLogoDark?: string;
      brandFavicon?: string;
      brandColor?: string;
      kaishaAvatar?: string;
      aiName?: string;
    } = {};
    if (b.brandName !== undefined) patch.brandName = String(b.brandName);
    if (b.brandTagline !== undefined) patch.brandTagline = String(b.brandTagline);
    if (b.aiName !== undefined) patch.aiName = String(b.aiName);
    if (b.brandColor !== undefined) patch.brandColor = String(b.brandColor);
    if (b.brandLogo !== undefined) {
      if (!validImage(b.brandLogo)) return NextResponse.json({ error: "The logo must be an image." }, { status: 400 });
      patch.brandLogo = b.brandLogo;
    }
    if (b.brandLogoDark !== undefined) {
      if (!validImage(b.brandLogoDark)) return NextResponse.json({ error: "The dark-mode logo must be an image." }, { status: 400 });
      patch.brandLogoDark = b.brandLogoDark;
    }
    if (b.brandFavicon !== undefined) {
      if (!validImage(b.brandFavicon)) return NextResponse.json({ error: "The favicon must be an image." }, { status: 400 });
      patch.brandFavicon = b.brandFavicon;
    }
    if (b.kaishaAvatar !== undefined) {
      if (!validImage(b.kaishaAvatar)) return NextResponse.json({ error: "The Kaisha avatar must be an image." }, { status: 400 });
      patch.kaishaAvatar = b.kaishaAvatar;
    }

    await setBranding(patch); // throws on an invalid colour
    await audit({ userId: admin.id, action: "settings.whitelabel", entity: "settings", detail: { keys: Object.keys(patch) } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ error: err instanceof Error ? err.message : "Save failed" }, { status: 400 });
  }
}
