/** settings/branding.ts — white-label branding + public URLs. Reads/writes via ./core only. */
import { readStored, mergeCredentials } from "./core";

/** The app's public base URL, for outbound webhook callbacks (Twilio StatusCallback etc.). */
export function publicAppUrl(): string {
  const host =
    process.env.APP_URL ??
    (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "");
  return host.replace(/\/$/, "");
}

/** Admin-configured white-label domain (origin only), or "" if unset. Read from the
 * raw settings blob so it need not thread through getCredentials(). */
export async function getWhiteLabelDomain(): Promise<string> {
  const s = await readStored();
  return (s.whiteLabelDomain ?? "").trim();
}

/** The base URL storefront-facing artifacts should use — the white-label domain when
 * set, else the default app URL. The WordPress plugin builds every embed/tracking/
 * download URL from this, so setting it white-labels the whole storefront surface. */
export async function publicBaseUrl(): Promise<string> {
  const d = await getWhiteLabelDomain();
  return d ? d.replace(/\/+$/, "") : publicAppUrl();
}

/** Set (or clear, with "") the white-label domain. Validates + stores origin only. */
export async function setWhiteLabelDomain(input: string): Promise<void> {
  const raw = input.trim();
  let value: string | undefined;
  if (raw) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new Error("Enter a full URL, e.g. https://crm.yourdomain.com");
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error("The domain must start with https://");
    }
    value = `${url.protocol}//${url.host}`;
  }
  // Clearing must REMOVE the key: a jsonb merge of {whiteLabelDomain: undefined}
  // would serialise the key away silently rather than delete a stored value.
  if (value) await mergeCredentials({ whiteLabelDomain: value });
  else await mergeCredentials({}, ["whiteLabelDomain"]);
}

export interface Branding {
  brandName: string | null;
  brandLogo: string | null;
  /** Dark-mode logo variant (falls back to brandLogo when null). */
  brandLogoDark: string | null;
  brandTagline: string | null;
  brandFavicon: string | null;
  brandColor: string | null;
  kaishaAvatar: string | null;
  aiName: string | null;
}

/** White-label branding overrides — all null when unset (app shows Roveki CRM defaults).
 * Read from the raw settings blob so it need not thread through getCredentials(). */
export async function getBranding(): Promise<Branding> {
  const s = await readStored();
  const v = (x: string | undefined) => {
    const t = (x ?? "").trim();
    return t ? t : null;
  };
  return {
    brandName: v(s.brandName),
    brandLogo: v(s.brandLogo),
    brandLogoDark: v(s.brandLogoDark),
    brandTagline: v(s.brandTagline),
    brandFavicon: v(s.brandFavicon),
    brandColor: v(s.brandColor),
    kaishaAvatar: v(s.kaishaAvatar),
    aiName: v(s.aiName),
  };
}

/** Filename-safe slug of the white-label brand name — for backup archive names
 * and similar artifacts, so a white-labelled workspace's files carry its own
 * brand rather than "roveki". Falls back to "roveki" when no brand name is set
 * (or when the name slugs to nothing, e.g. all symbols). */
export async function brandFileSlug(): Promise<string> {
  const { brandName } = await getBranding();
  const slug = (brandName ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return slug || "roveki";
}

/** Set/clear branding (an empty string clears a field). Caps image sizes and
 * validates the accent colour. Only provided fields are touched. */
export async function setBranding(patch: {
  brandName?: string;
  brandLogo?: string;
  brandLogoDark?: string;
  brandTagline?: string;
  brandFavicon?: string;
  brandColor?: string;
  kaishaAvatar?: string;
  aiName?: string;
}): Promise<void> {
  // Atomic jsonb merge over only the named keys (set) / removed keys (clear) — the
  // old whole-blob rewrite could drop a secret saved by another instance seconds
  // earlier, and branding saves are big (logo data-URLs) and frequent.
  const set: Record<string, unknown> = {};
  const remove: string[] = [];
  const put = (
    key: "brandName" | "brandLogo" | "brandLogoDark" | "brandTagline" | "brandFavicon" | "kaishaAvatar" | "aiName",
    val: string | undefined,
    max: number,
  ) => {
    if (val === undefined) return;
    const t = val.trim();
    if (t) set[key] = t.slice(0, max);
    else remove.push(key);
  };
  put("brandName", patch.brandName, 80);
  put("brandTagline", patch.brandTagline, 60);
  put("brandLogo", patch.brandLogo, 700_000);
  put("brandLogoDark", patch.brandLogoDark, 700_000);
  put("brandFavicon", patch.brandFavicon, 200_000);
  put("kaishaAvatar", patch.kaishaAvatar, 700_000);
  put("aiName", patch.aiName, 40);
  if (patch.brandColor !== undefined) {
    const c = patch.brandColor.trim();
    if (!c) remove.push("brandColor");
    else if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(c)) set.brandColor = c;
    else throw new Error("Enter a valid hex colour, e.g. #2563eb");
  }
  if (Object.keys(set).length || remove.length) await mergeCredentials(set, remove);
}
