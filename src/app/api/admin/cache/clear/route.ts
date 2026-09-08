import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/session";
import { ROLE_SETS } from "@/lib/roles";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { audit } from "@/lib/audit";
import { bustCache, CACHE_NAMESPACES } from "@/lib/cache";

export const dynamic = "force-dynamic";

/**
 * Clear cached read results — the manual override for Super Admin → Cache.
 *
 * Safe by construction: everything behind this cache is DERIVED from the
 * database and recomputed on the next read, so the worst outcome of clearing is
 * a handful of slow page loads. Nothing here can destroy data.
 *
 * Restricted to the known namespaces rather than taking a free-text prefix. The
 * cache shares its Redis keyspace with rate-limit and lock keys; an arbitrary
 * prefix would let this endpoint SCAN and DELETE those too, which would drop
 * rate limiting and could release a lock held by a running sync.
 */
export async function POST(req: Request) {
  try {
    const user = await requireRole(...ROLE_SETS.adminOnly);
    const parsed = await parseBody(
      req,
      z.object({ namespace: z.enum(["all", ...CACHE_NAMESPACES] as [string, ...string[]]) }),
    );
    if (!parsed.ok) return parsed.response;

    const ns = parsed.data.namespace;
    const targets = ns === "all" ? [...CACHE_NAMESPACES] : [ns];
    await bustCache(...targets);
    await audit({
      userId: user.id,
      action: "cache.clear",
      entity: "cache",
      entityId: ns,
      detail: { namespaces: targets },
    });
    return NextResponse.json({ ok: true, cleared: targets });
  } catch (err) {
    return handleApiError(err, { tag: "[cache] clear failed:" });
  }
}
