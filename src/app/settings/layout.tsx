import type { ReactNode } from "react";
import { getCurrentUser } from "@/lib/session";
import { enabledPluginIds } from "@/lib/plugins";
import { SettingsTabs } from "@/components/settings/settings-tabs";

export const dynamic = "force-dynamic";

export default async function SettingsLayout({ children }: { children: ReactNode }) {
  const [me, enabledPlugins] = await Promise.all([getCurrentUser(), enabledPluginIds()]);
  return (
    <div>
      <SettingsTabs role={me?.role} enabledPlugins={enabledPlugins} />
      {children}
    </div>
  );
}
