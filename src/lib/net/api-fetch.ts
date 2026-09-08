import { toast } from "sonner";

/**
 * Small client helper collapsing the ubiquitous "fetch → parse JSON → toast on
 * ok/!ok" pattern. Returns the parsed body on success, or null on failure (after
 * showing an error toast) so callers branch with a simple `if (data)`.
 *
 * Behaviour matches the hand-rolled blocks it replaces: when `errorMessage` is
 * given it is shown verbatim on failure (a fixed message); otherwise the server's
 * `{ error }` field is surfaced, then a generic fallback.
 */
export interface ApiFetchOptions extends Omit<RequestInit, "body"> {
  /** Convenience JSON body — sets method POST + content-type when no method given. */
  json?: unknown;
  body?: BodyInit | null;
  /** Toast shown on success (omit for no success toast). */
  success?: string;
  /** Fixed error toast; takes precedence over the server's error field. */
  errorMessage?: string;
}

export async function apiFetch<T = Record<string, unknown>>(
  url: string,
  opts: ApiFetchOptions = {},
): Promise<T | null> {
  const { json, success, errorMessage, ...init } = opts;
  if (json !== undefined) {
    init.method = init.method ?? "POST";
    init.headers = { "content-type": "application/json", ...(init.headers as Record<string, string> | undefined) };
    (init as RequestInit).body = JSON.stringify(json);
  }
  try {
    const res = await fetch(url, init as RequestInit);
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) {
      toast.error(errorMessage ?? data.error ?? "Something went wrong");
      return null;
    }
    if (success) toast.success(success);
    return data;
  } catch {
    toast.error(errorMessage ?? "Network error — please try again");
    return null;
  }
}
