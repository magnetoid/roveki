import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { handleApiError } from "@/lib/net/api-error";
import { parseBody } from "@/lib/net/parse-body";
import { getPlaybook } from "@/lib/ai-playbook/store";
import { resolvePageContext } from "@/lib/ai-playbook/context";
import type { PlaybookResponse } from "@/lib/ai-playbook/types";
import { getRoleAccess } from "@/lib/settings";
import { roleCanSee } from "@/lib/roles";
import { guardPlugin, isPluginEnabled } from "@/lib/plugins";
import { aiRateLimit } from "@/lib/net/ai-rate";

export const dynamic = "force-dynamic";

// Pure laxness mirror of the old cast — the route typeof-guards `path` and checks `refresh === true`.
const playbookSchema = z
  .object({
    path: z.unknown().optional(), // route typeof-guards + `.startsWith("/")`
    refresh: z.custom<boolean>().optional(), // route checks `body.refresh === true`
  })
  .passthrough();

/** AI Playbook drawer payload for the current page.
 * Body: { path: string, refresh?: boolean }.
 *
 * The drawer surfaces the same rollups its page does, so it MUST honour the same
 * gate as that page — `path` is caller-supplied, so without this a commerce-blind
 * role (crm: analytics=false) could POST {"path":"/"} and read store revenue/AOV
 * through the overview context, or {"path":"/pipeline"} with the deals plugin off. */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    // The advice card on AI Insights is this route's only caller, so the route
    // belongs to that plugin: off, it must not generate advice (or spend AI
    // tokens) for someone who POSTs to it directly.
    const off = await guardPlugin("ai-insights");
    if (off) return off;
    const parsed = await parseBody(req, playbookSchema);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    const path = typeof body.path === "string" && body.path.startsWith("/") ? body.path : "/";
    const def = resolvePageContext(path);
    const allowed =
      roleCanSee(user.role, def.section, await getRoleAccess()) &&
      (!def.plugin || (await isPluginEnabled(def.plugin)));
    if (!allowed) {
      // Graceful-off, NOT a 403. The drawer is mounted app-wide, and any page
      // outside the pipeline/contacts/marketing contexts resolves to the OVERVIEW
      // context (section "analytics") — so a hard error made the drawer show a raw
      // "forbidden" with a dead Try-again button for commerce-blind roles on the
      // CRM pages they're entitled to use. Withhold the data, not the page.
      return NextResponse.json({
        pageKey: def.key,
        label: def.label,
        configured: false,
        unavailable: true,
        headline: "",
        items: [],
        chips: [],
        model: null,
        createdAt: null,
        stale: false,
      } satisfies PlaybookResponse);
    }
    // Normal loads serve the cached playbook; only an explicit refresh forces a
    // model call, so that's the only path that needs a ceiling.
    if (body.refresh === true) {
      const limited = await aiRateLimit(user.id, "playbook-refresh", 10);
      if (limited) return limited;
    }
    const data = await getPlaybook(path, { refresh: body.refresh === true });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err, { tag: "[playbook] failed:", message: "Couldn't generate the playbook." });
  }
}
