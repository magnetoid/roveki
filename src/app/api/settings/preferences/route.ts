import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import {
  getUserPreferences,
  saveUserPreferences,
  CHANNELS,
  DENSITIES,
  CHAT_AVAILABILITY,
  FONTS,
  TEXT_SIZES,
  CONTACT_COLUMN_KEYS,
  COMPANY_COLUMN_KEYS,
  MAX_CONTACT_VIEWS,
  MAX_CONTACT_VIEW_NAME,
  MAX_CONTACT_VIEW_QUERY,
  type ContactView,
  type UserPreferences,
} from "@/lib/crm/preferences";

export const dynamic = "force-dynamic";

const inSet = <T extends readonly string[]>(set: T, v: unknown): v is T[number] =>
  typeof v === "string" && (set as readonly string[]).includes(v);

// Exact permissive twin of the old `as Record<string, unknown>` cast — every
// field is checked/coerced by hand below, so the schema constrains nothing.
const preferencesSchema = z.custom<Record<string, unknown>>();

/** Return the current user's preferences (used to seed client surfaces like the
 * click-to-call dialog's default calling number). */
export async function GET() {
  try {
    const user = await requireUser();
    return NextResponse.json({ preferences: await getUserPreferences(user.id) });
  } catch (err) {
    return handleApiError(err);
  }
}

/** Validate + persist a PARTIAL preferences update — only the keys present in the
 * body are changed, so the Preferences page and the Quick-settings popup can each
 * send their own subset without wiping the other's fields. */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const parsed = await parseBody(req, preferencesSchema);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    const current = await getUserPreferences(user.id);
    const next: UserPreferences = { ...current };

    if ("receiveDigest" in b) next.receiveDigest = Boolean(b.receiveDigest);
    if ("defaultChannel" in b) next.defaultChannel = inSet(CHANNELS, b.defaultChannel) ? b.defaultChannel : "email";
    if ("density" in b) next.density = inSet(DENSITIES, b.density) ? b.density : "comfortable";
    if ("fontChoice" in b) next.fontChoice = inSet(FONTS, b.fontChoice) ? b.fontChoice : "figtree";
    if ("textSize" in b) next.textSize = inSet(TEXT_SIZES, b.textSize) ? b.textSize : "md";
    if ("chatAvailability" in b) next.chatAvailability = inSet(CHAT_AVAILABILITY, b.chatAvailability) ? b.chatAvailability : "online";
    if ("chatAutoAssign" in b) next.chatAutoAssign = Boolean(b.chatAutoAssign);
    if ("notifySound" in b) next.notifySound = Boolean(b.notifySound);
    if ("notifyToast" in b) next.notifyToast = Boolean(b.notifyToast);
    if ("webPushEnabled" in b) next.webPushEnabled = Boolean(b.webPushEnabled);
    if ("operatorPhone" in b) {
      const cleaned =
        typeof b.operatorPhone === "string" ? b.operatorPhone.replace(/[^\d+()\s-]/g, "").trim().slice(0, 32) : "";
      next.operatorPhone = cleaned || undefined;
    }
    if ("contactColumns" in b) {
      const arr = Array.isArray(b.contactColumns) ? b.contactColumns : [];
      const valid = CONTACT_COLUMN_KEYS as readonly string[];
      // Dedup, drop unknown keys, always keep the mandatory "name" column.
      const clean = [...new Set(["name", ...arr.filter((k): k is string => typeof k === "string" && valid.includes(k))])];
      next.contactColumns = clean;
    }
    if ("companyColumns" in b) {
      const arr = Array.isArray(b.companyColumns) ? b.companyColumns : [];
      const valid = COMPANY_COLUMN_KEYS as readonly string[];
      // Same rules as contactColumns; "company" is the mandatory column here.
      const clean = [...new Set(["company", ...arr.filter((k): k is string => typeof k === "string" && valid.includes(k))])];
      next.companyColumns = clean;
    }

    if ("contactViews" in b) {
      // A saved view is a name plus a query string, and both arrive from the
      // browser — so both are bounded and scrubbed here rather than trusted.
      // The query keeps only its own text: it is fed back through
      // `new URLSearchParams(...)` on the next render, never eval'd or
      // interpolated into SQL, and every filter it names is re-validated by
      // buildFilters like any other URL.
      const arr = Array.isArray(b.contactViews) ? b.contactViews : [];
      const clean: ContactView[] = [];
      for (const raw of arr.slice(0, MAX_CONTACT_VIEWS)) {
        if (typeof raw !== "object" || raw === null) continue;
        const v = raw as Record<string, unknown>;
        const name = typeof v.name === "string" ? v.name.trim().slice(0, MAX_CONTACT_VIEW_NAME) : "";
        const query = typeof v.query === "string" ? v.query.trim().slice(0, MAX_CONTACT_VIEW_QUERY) : "";
        const id = typeof v.id === "string" && v.id.trim() ? v.id.trim().slice(0, 40) : null;
        if (!name || !query || !id) continue;
        if (clean.some((c) => c.id === id)) continue;
        clean.push({ id, name, query });
      }
      next.contactViews = clean;
    }

    await saveUserPreferences(user.id, next);
    return NextResponse.json({ ok: true, preferences: next });
  } catch (err) {
    return handleApiError(err, { tag: "[settings/preferences] failed:" });
  }
}
