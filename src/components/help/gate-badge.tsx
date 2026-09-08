/**
 * "Manager and above" · "Needs the Campaigns plugin".
 *
 * Guides are never hidden by role or by a switched-off plugin — they are badged.
 * Someone who can't find an article has no way to tell whether it doesn't exist
 * or isn't for them; a badge tells them exactly what to ask an admin for.
 *
 * The text comes from `gateLabel`, which derives it from the live role and
 * plugin names rather than restating them. That matters: /about shipped a
 * hand-written roles grid listing four roles when there were five, and nothing
 * caught it.
 *
 * `enabled` is optional so this stays a pure component. Pages that know the
 * shop's plugin state pass it, and the badge then says whether you actually have
 * the thing — which is more useful than the requirement alone.
 */
import { gateLabel, gateTone, type HelpGate } from "@/lib/help";
import { Badge } from "@/components/ui/badge";
import { RiLockLine, RiPuzzleLine, RiPlugLine } from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";

const TONE = {
  role: "border-violet-500/40 text-violet-700 dark:text-violet-300",
  plugin: "border-sky-500/40 text-sky-700 dark:text-sky-300",
  needs: "border-amber-500/40 text-amber-700 dark:text-amber-300",
} as const;

const ICON = { role: RiLockLine, plugin: RiPuzzleLine, needs: RiPlugLine } as const;

export function GateBadge({ gate, enabled }: { gate: HelpGate; enabled?: boolean }) {
  const tone = gateTone(gate);
  const Icon = ICON[tone];
  return (
    <Badge variant="outline" className={cn("gap-1.5 font-normal", TONE[tone])}>
      <Icon className="size-3" />
      {gateLabel(gate)}
      {gate.kind === "plugin" && enabled === false ? (
        <span className="opacity-70">· switched off</span>
      ) : gate.kind === "plugin" && enabled === true ? (
        <span className="opacity-70">· on</span>
      ) : null}
    </Badge>
  );
}

export function GateBadges({ gates, enabledPlugins }: { gates?: HelpGate[]; enabledPlugins?: string[] }) {
  if (!gates?.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {gates.map((g, i) => (
        <GateBadge
          key={i}
          gate={g}
          enabled={g.kind === "plugin" && enabledPlugins ? enabledPlugins.includes(g.id) : undefined}
        />
      ))}
    </div>
  );
}
