/** Janus's switches and connection, kept in the settings blob beside the rest. */
import { mergeCredentials, readStored } from "@/lib/settings";

interface StoredJanus {
  janusReadOnly?: boolean;
  janusUrl?: string;
  janusApiKey?: string;
  janusRoutinesEnabled?: boolean;
}

export interface JanusSettings {
  /** Writes and proposals are refused; reads still work. An admin's brake. */
  readOnly: boolean;
  /** Where Janus's own API is, on the private network: http://janus:8642 */
  url: string | null;
  /** Whether a key for that API is stored. The key itself is never returned. */
  apiKeySet: boolean;
  /** Whether Roveki wakes Janus on the routines' schedule. */
  routinesEnabled: boolean;
}

export async function getJanusSettings(): Promise<JanusSettings> {
  const s = (await readStored()) as StoredJanus;
  const url = (s.janusUrl ?? process.env.JANUS_URL ?? "").trim();
  const apiKey = (s.janusApiKey ?? process.env.JANUS_API_KEY ?? "").trim();
  return {
    readOnly: s.janusReadOnly === true,
    url: url || null,
    apiKeySet: Boolean(apiKey),
    routinesEnabled: s.janusRoutinesEnabled === true,
  };
}

/** The connection Roveki uses to wake Janus. Server-side only. */
export async function getJanusConnection(): Promise<{ url: string; apiKey: string } | null> {
  const s = (await readStored()) as StoredJanus;
  const url = (s.janusUrl ?? process.env.JANUS_URL ?? "").trim().replace(/\/+$/, "");
  const apiKey = (s.janusApiKey ?? process.env.JANUS_API_KEY ?? "").trim();
  return url && apiKey ? { url, apiKey } : null;
}

export async function setJanusReadOnly(readOnly: boolean): Promise<void> {
  await mergeCredentials({ janusReadOnly: readOnly });
}

export async function setJanusRoutinesEnabled(enabled: boolean): Promise<void> {
  await mergeCredentials({ janusRoutinesEnabled: enabled });
}

/** Set or clear the connection. An empty string clears that field; undefined
 * leaves it alone (so saving the URL does not wipe a key the form never shows). */
export async function setJanusConnection(patch: { url?: string; apiKey?: string }): Promise<void> {
  const set: Record<string, unknown> = {};
  const remove: string[] = [];
  if (patch.url !== undefined) {
    const url = patch.url.trim().replace(/\/+$/, "");
    if (!url) remove.push("janusUrl");
    else if (!/^https?:\/\/[^\s/]+/.test(url)) throw new Error("Enter Janus's address as http://host:port");
    else set.janusUrl = url;
  }
  if (patch.apiKey !== undefined) {
    const key = patch.apiKey.trim();
    if (key) set.janusApiKey = key;
    else remove.push("janusApiKey");
  }
  if (Object.keys(set).length || remove.length) await mergeCredentials(set, remove);
}
