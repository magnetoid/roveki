/** settings/plugins.ts — plugin on/off READ accessor. The WRITE (setPluginEnabled,
 * the nested plugins-map merge) lives in ./core. Reads via ./core only. */
import { readStored } from "./core";

/** Raw plugin on/off map from the settings blob (pluginId → enabled). */
export async function pluginEnabledMap(): Promise<Record<string, boolean>> {
  const s = await readStored();
  return s.plugins ?? {};
}
