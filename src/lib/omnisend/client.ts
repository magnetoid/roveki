import { config } from "@/lib/config";
import { getCredentials, isOmnisendWriteEnabled } from "@/lib/settings";
import { fetchWithRetry } from "@/lib/http";
import { deadline } from "@/lib/runtime/deadline";
import type { ValidationResult } from "@/lib/connections/types";

export class OmnisendError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "OmnisendError";
    this.status = status;
  }
}

type QueryValue = string | number | boolean | undefined;

export interface OmnisendRequest {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  query?: Record<string, QueryValue>;
  body?: unknown;
  /** Override the default retry count. Set 0 for non-idempotent writes (e.g. the
   * custom-event POST) so a lost response isn't re-sent and doesn't double-fire. */
  retries?: number;
}

export async function omnisendFetch<T = unknown>(
  path: string,
  opts: OmnisendRequest = {},
): Promise<T> {
  const method = opts.method ?? "GET";

  // Master safety switch: a write (non-GET) requires Omnisend write to be enabled
  // in Settings → Connectors. Reads (GET) are always allowed when a key is set.
  // This is the single chokepoint that gates EVERY Omnisend write, regardless of caller.
  if (method !== "GET" && !(await isOmnisendWriteEnabled())) {
    throw new OmnisendError("Omnisend write is disabled. Enable it in Settings → Connectors.");
  }

  const creds = await getCredentials();
  // Reads authenticate with the read-only key when one is configured; writes (the
  // gate above already blocks them unless enabled) always use the primary key.
  const key = method === "GET" ? (creds.omnisendReadonlyApiKey || creds.omnisendApiKey) : creds.omnisendApiKey;
  if (!key) throw new OmnisendError("Omnisend API key is not configured");

  const url = new URL(`${config.omnisend.apiBase}/${path.replace(/^\//, "")}`);
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v !== undefined) url.searchParams.set(k, String(v));
  }

  const res = await fetchWithRetry(
    url,
    {
      method,
      headers: {
        "X-API-KEY": key,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: opts.body != null ? JSON.stringify(opts.body) : undefined,
    },
    { retries: opts.retries ?? 4, baseDelayMs: 1000, timeoutMs: 45_000 },
  );

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new OmnisendError(`Omnisend ${res.status} on ${path}: ${body.slice(0, 300)}`, res.status);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** Quick authenticated check used by the Connections panel (read-only GET). */
export async function validateOmnisend(): Promise<ValidationResult> {
  const start = performance.now();
  try {
    await omnisendFetch("contacts", { query: { limit: 1 } });
    return {
      ok: true,
      latencyMs: Math.round(performance.now() - start),
      message: "Connected.",
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - start),
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Raw Omnisend campaign shape (account-level aggregates only). */
export interface OmnisendCampaignApi {
  campaignID?: string;
  id?: string;
  name?: string;
  type?: string; // email | sms | push | …
  status?: string;
  startDate?: string;
  sentDate?: string;
  byChannels?: {
    email?: { sent?: number; opened?: number; clicked?: number; revenue?: number };
  };
  sent?: number;
  opened?: number;
  clicked?: number;
  revenue?: number;
}
interface CampaignsResp {
  campaigns?: OmnisendCampaignApi[];
  paging?: { next?: string | null };
}

/**
 * Read-only: page the Omnisend Campaigns API and return every campaign.
 * Mirrors the limit+after cursor pagination used by enrichFromOmnisend.
 *
 * BUDGETED. This is called from the daily cron and sits ahead of the Google
 * Calendar and Tasks syncs that nothing else drives. Unbounded, an account with
 * a long campaign history simply eats the rest of the 300-second function — and
 * because a platform kill raises nothing catchable, that failure is completely
 * silent and repeats every night. Exactly the shape that froze the pipeline for
 * a week, in a different subsystem.
 *
 * Stopping early is safe here in a way it is not everywhere: campaign stats are
 * a read-only refresh of a mirror, so a truncated pass leaves older campaigns
 * showing yesterday's numbers rather than corrupting anything. `truncated` is
 * returned so the caller can say so instead of quietly reporting a short list as
 * the whole set.
 */
export async function listCampaigns(
  opts: { max?: number; budgetMs?: number; after?: string | null } = {},
): Promise<{ campaigns: OmnisendCampaignApi[]; truncated: boolean; nextAfter: string | null }> {
  const max = opts.max ?? Number.POSITIVE_INFINITY;
  const d = deadline(opts.budgetMs);
  const out: OmnisendCampaignApi[] = [];
  // RESUMES. This used to start at page 1 every time and throw the cursor away
  // on truncation, so "resuming next run" was false: on any night the cron ran
  // long the budget allowed one page, and campaign 101 onward was never
  // refreshed again by the scheduled path — for good. The consent refresh next
  // door already does this, with a comment saying exactly why.
  let after: string | undefined = opts.after ?? undefined;
  do {
    const r = await omnisendFetch<CampaignsResp>("campaigns", { query: { limit: 100, after } });
    for (const c of r.campaigns ?? []) {
      out.push(c);
      if (out.length >= max) return { campaigns: out, truncated: true, nextAfter: after ?? null };
    }
    const next = r.paging?.next;
    after = next ? (new URL(next).searchParams.get("after") ?? undefined) : undefined;
    // Checked AFTER a page, so a zero budget still makes one call and returns
    // something rather than nothing — the same rule the consent refresh follows.
    if (after && d.expired()) {
      console.warn(`[omnisend] campaign listing hit its budget after ${out.length} campaigns — resuming next run`);
      return { campaigns: out, truncated: true, nextAfter: after };
    }
  } while (after);
  // A completed pass returns null, which the caller stores — so the next run
  // starts from the beginning again rather than being stuck at the old tail.
  return { campaigns: out, truncated: false, nextAfter: null };
}
