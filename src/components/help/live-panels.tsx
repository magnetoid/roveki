/**
 * Panels that render this shop's actual configuration, not a description of it.
 *
 * These exist because the page they replace went stale in exactly the way prose
 * always does. /about hand-listed the roles and shipped FOUR when there are five
 * — the `crm` role was simply missing, so the one role with genuinely surprising
 * behaviour (same rank as Sales, but blind to every store figure) was undocumented.
 * README made the same mistake with plugins: nine, when there are twelve.
 *
 * Rendering the registry means adding role six or plugin thirteen makes these
 * panels grow a row on their own. There is nothing left to forget to update.
 *
 * Server components — they read plugin state, which needs the database. They are
 * imported ONLY by the article page, never by the client renderer.
 */
import Link from "next/link";
import { listPluginViews } from "@/lib/plugins";
import { ROLES, ROLE_META, type Role } from "@/lib/roles";
import { Badge } from "@/components/ui/badge";
import { RiCheckLine, RiCloseLine, RiPlugLine } from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";

export async function LivePluginsPanel() {
  const views = await listPluginViews();
  const on = views.filter((v) => v.enabled).length;

  return (
    <section className="space-y-3">
      <p className="text-sm text-muted-foreground">
        What&rsquo;s switched on in this workspace right now — {on} of {views.length}. An admin changes these in
        Super&nbsp;Admin&nbsp;&rarr;&nbsp;Plugins.
      </p>
      <div className="overflow-hidden rounded-lg border">
        <table className="w-full text-13">
          <tbody>
            {views.map((v) => (
              <tr key={v.id} className="border-b last:border-0">
                <td className="p-3 align-top">
                  <span className="font-medium">{v.name}</span>
                  {v.detail ? <span className="mt-0.5 block text-xs text-muted-foreground">{v.detail}</span> : null}
                </td>
                <td className="w-32 p-3 align-top">
                  <Badge
                    variant="outline"
                    className={cn(
                      "gap-1 font-normal",
                      v.enabled ? "border-emerald-500/50 text-emerald-700 dark:text-emerald-400" : "text-muted-foreground",
                    )}
                  >
                    {v.enabled ? <RiCheckLine className="size-3" /> : <RiCloseLine className="size-3" />}
                    {v.enabled ? "On" : "Off"}
                  </Badge>
                </td>
                <td className="w-28 p-3 align-top text-right">
                  {v.configHref ? (
                    <Link href={v.configHref} className="text-xs text-primary hover:underline">
                      Settings
                    </Link>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <RiPlugLine className="mt-0.5 size-4 shrink-0" />
        <span>
          Switched on isn&rsquo;t the same as ready. Several of these also need a service connected before they do
          anything — the detail line above says which, and{" "}
          <Link href="/settings/connectors" className="font-medium text-foreground underline">
            Settings &rarr; Connectors
          </Link>{" "}
          is where that happens.
        </span>
      </p>
    </section>
  );
}

export function LiveRolesPanel({ me }: { me?: Role }) {
  return (
    <section className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {ROLES.map((role) => {
          const meta = ROLE_META[role];
          const isMe = me === role;
          return (
            <div key={role} className={cn("rounded-xl border bg-card/40 p-4", isMe && "ring-1 ring-primary")}>
              <div className="flex items-center gap-2">
                <span className="font-medium">{meta.label}</span>
                {isMe ? (
                  <span className="ml-auto text-10p5 font-semibold uppercase tracking-[0.07em] text-primary">you</span>
                ) : null}
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{meta.description}</p>
            </div>
          );
        })}
      </div>
      <p className="text-sm text-muted-foreground">
        Higher levels can do everything the ones below them can, with one deliberate exception: <strong>CRM</strong>{" "}
        sits at the same level as Sales but cannot see store data at all.
      </p>
    </section>
  );
}
