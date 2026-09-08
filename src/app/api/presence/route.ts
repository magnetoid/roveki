import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { listPresence } from "@/lib/runtime/presence";
import { getClient } from "@/db";

export const dynamic = "force-dynamic";

/**
 * Live on-site presence for the CRM "Live" view. Identified visitors are matched
 * to a CRM contact by email so the UI can link straight to the 360.
 */
export async function GET() {
  try {
    await requireUser();
    const online = await listPresence();
    const emails = [...new Set(online.map((p) => p.email).filter((e): e is string => Boolean(e)))];

    const match = new Map<string, { customerKey: string; name: string | null }>();
    if (emails.length) {
      const { rows } = await getClient().query<{
        customer_key: string;
        email: string;
        first_name: string | null;
        last_name: string | null;
      }>(
        `select customer_key, email, first_name, last_name from customer_metrics where lower(email) = any($1::text[])`,
        [emails],
      );
      for (const r of rows) {
        const nm = [r.first_name, r.last_name].filter(Boolean).join(" ") || null;
        match.set(r.email.toLowerCase(), { customerKey: r.customer_key, name: nm });
      }
    }

    const visitors = online.map((p) => {
      const m = p.email ? match.get(p.email) : undefined;
      return {
        key: p.key,
        name: p.name || m?.name || null,
        email: p.email ?? null,
        page: p.page ?? null,
        title: p.title ?? null,
        anon: p.anon,
        at: p.at,
        customerKey: m?.customerKey ?? null,
      };
    });
    return NextResponse.json({ count: visitors.length, visitors });
  } catch (err) {
    return handleApiError(err, { tag: "[api/presence] failed:" });
  }
}
