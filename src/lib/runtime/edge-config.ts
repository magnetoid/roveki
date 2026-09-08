/**
 * Vercel Edge Config for the workspace MFA policy — read at the edge (proxy.ts)
 * so a not-yet-enrolled user under a "required" policy is redirected to
 * enrollment BEFORE any page's server component runs. That closes the gap the
 * client gate and server-side requireUser() leave open: the page RSC still
 * executes (and fetches) behind them even though its output is hidden/blocked.
 *
 * Graceful-off: with no EDGE_CONFIG the read returns undefined and the proxy
 * enforces nothing extra (server-side requireUser() remains the hard gate, so
 * this is a defence-in-depth optimisation, never the only guard). The best-effort
 * write-through keeps Edge Config in sync with the DB (the source of truth) when a
 * Vercel API token is present; without one, set `mfaPolicy` once in the Edge
 * Config dashboard instead.
 *
 * No SDK dependency — Edge Config's read/write REST endpoints are plain fetches,
 * which keeps proxy.ts (edge runtime) lean.
 */
import type { MfaPolicy } from "@/lib/settings";

interface EdgeConn {
  id: string;
  token: string;
  base: string;
}

/** Parse the `EDGE_CONFIG` connection string (https://<host>/<id>?token=<t>). */
function parseEdgeConfig(): EdgeConn | null {
  const raw = process.env.EDGE_CONFIG;
  if (!raw) return null;
  try {
    const u = new URL(raw);
    const id = u.pathname.replace(/^\/+/, "");
    const token = u.searchParams.get("token") ?? "";
    if (!id || !token) return null;
    return { id, token, base: `${u.protocol}//${u.host}` };
  } catch {
    return null;
  }
}

const POLICIES = new Set<MfaPolicy>(["off", "optional", "required"]);

/** Read the MFA policy mirror from Edge Config, or undefined when unavailable /
 * unset / unreachable. Kept fast (short timeout) — it runs in the proxy. */
export async function getEdgeMfaPolicy(): Promise<MfaPolicy | undefined> {
  const conn = parseEdgeConfig();
  if (!conn) return undefined;
  try {
    const res = await fetch(`${conn.base}/${conn.id}/item/mfaPolicy?token=${encodeURIComponent(conn.token)}`, {
      signal: AbortSignal.timeout(1_500),
    });
    if (!res.ok) return undefined; // 404 = key not set yet; anything else = unknown
    const value = (await res.json()) as unknown;
    return typeof value === "string" && POLICIES.has(value as MfaPolicy) ? (value as MfaPolicy) : undefined;
  } catch {
    return undefined;
  }
}

/** Best-effort mirror of the MFA policy into Edge Config so the edge read above
 * sees changes. No-op without VERCEL_API_TOKEN (then set `mfaPolicy` once in the
 * Edge Config dashboard); failures are logged, never thrown. */
export async function syncMfaPolicyToEdge(policy: MfaPolicy): Promise<void> {
  const conn = parseEdgeConfig();
  const apiToken = process.env.VERCEL_API_TOKEN;
  if (!conn || !apiToken) return;
  const teamId = process.env.VERCEL_TEAM_ID;
  const url = `https://api.vercel.com/v1/edge-config/${conn.id}/items${teamId ? `?teamId=${encodeURIComponent(teamId)}` : ""}`;
  try {
    const res = await fetch(url, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ items: [{ operation: "upsert", key: "mfaPolicy", value: policy }] }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) {
      console.error(`[edge-config] mfaPolicy sync → HTTP ${res.status} (edge enforcement may lag until the value is set)`);
    }
  } catch (e) {
    console.error("[edge-config] mfaPolicy sync failed:", e instanceof Error ? e.message : e);
  }
}
