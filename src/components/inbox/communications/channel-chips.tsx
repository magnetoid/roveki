"use client";

/**
 * The channel picker: a single-select row whose unavailable options SAY WHY.
 *
 * Three hand-rolled versions of this row existed before it, and they disagreed
 * about the most important case. The new-message dialog disabled an unusable
 * chip with a bare "No phone on file"; the thread composer dropped the chip from
 * the row entirely, which is indistinguishable from the channel not existing.
 * Neither knew whether the provider behind the channel was even connected.
 *
 * It lives here rather than in briefing/primitives.tsx on purpose: primitives
 * are stateless server components, and this is a client control. The decision it
 * renders comes from `channelReachability()` — this module only draws it.
 */
import { channelMeta as chan } from "@/lib/channels";
import type { ChannelReach } from "@/lib/messaging/reachability";
import { cn } from "@/lib/utils";

export function ChannelChips({
  channels,
  value,
  onChange,
  state,
  size = "sm",
  className,
}: {
  channels: readonly string[];
  value: string | null;
  onChange: (channel: string) => void;
  /** Per-channel verdict from `channelReachability()`. A channel missing from
   *  the map is treated as usable — absence is not a refusal. */
  state: Record<string, ChannelReach>;
  size?: "sm" | "xs";
  className?: string;
}) {
  const selected = value ? state[value] : undefined;
  return (
    <div className={className}>
      <div className="flex flex-wrap gap-1.5">
        {channels.map((c) => {
          const m = chan(c);
          const reach = state[c];
          const ok = reach ? reach.ok : true;
          const active = value === c;
          return (
            <button
              key={c}
              type="button"
              disabled={!ok}
              onClick={() => onChange(c)}
              // The reason is on the chip AND on the line below, never on the
              // tooltip alone: a tooltip is unreachable by touch and by keyboard,
              // and this is the sentence that explains a dead Send button.
              title={ok ? m.label : (reach?.reason ?? m.label)}
              aria-disabled={!ok}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg border transition-all outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                size === "xs" ? "px-2 py-1 text-xs" : "px-2.5 py-1.5 text-sm",
                active
                  ? "border-primary bg-primary/5 font-semibold ring-1 ring-primary/25"
                  : "border-border hover:bg-muted",
                !ok && "cursor-not-allowed opacity-40 hover:bg-transparent",
              )}
            >
              <m.Icon className={cn(size === "xs" ? "size-3.5" : "size-4", active ? m.accent : "text-muted-foreground")} />
              {m.label}
            </button>
          );
        })}
      </div>
      {selected && !selected.ok && selected.reason ? (
        <p className="mt-1.5 text-xs leading-snug text-muted-foreground">{selected.reason}</p>
      ) : null}
    </div>
  );
}
