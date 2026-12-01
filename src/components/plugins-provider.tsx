"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";

const PluginsContext = createContext<ReadonlySet<string>>(new Set());

/** Makes the enabled-plugin list (already dependency-aware) available to client components. */
export function PluginsProvider({ enabled, children }: { enabled: string[]; children: ReactNode }) {
  const set = useMemo(() => new Set(enabled), [enabled]);
  return <PluginsContext.Provider value={set}>{children}</PluginsContext.Provider>;
}

export function usePluginOn(id: string): boolean {
  return useContext(PluginsContext).has(id);
}

/** Whether the "Online store" switch is on. */
export function useStoreOn(): boolean {
  return usePluginOn("store");
}
