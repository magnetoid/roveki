"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";

/** `null` = no provider above. That is NOT "nothing enabled": see `pluginOn`. */
const PluginsContext = createContext<ReadonlySet<string> | null>(null);

/**
 * Whether plugin `id` is on, given the provider's set (or `null` with no provider).
 *
 * With no provider the Online store reads ON — its default — so a client component
 * rendered outside the provider (a route that forgot to wrap) still shows the live
 * store's UI instead of silently hiding it. Every other plugin reads off there.
 */
export function pluginOn(enabled: ReadonlySet<string> | null, id: string): boolean {
  if (enabled === null) return id === "store";
  return enabled.has(id);
}

/** Makes the enabled-plugin list (already dependency-aware) available to client components. */
export function PluginsProvider({ enabled, children }: { enabled: string[]; children: ReactNode }) {
  const set = useMemo(() => new Set(enabled), [enabled]);
  return <PluginsContext.Provider value={set}>{children}</PluginsContext.Provider>;
}

export function usePluginOn(id: string): boolean {
  return pluginOn(useContext(PluginsContext), id);
}

/** Whether the "Online store" switch is on. */
export function useStoreOn(): boolean {
  return usePluginOn("store");
}
