/** settings/security.ts — MFA policy, per-role access + MCP access/read-only.
 * Reads/writes via ./core only. */
import { readStored, mergeCredentials } from "./core";

import type { RoleAccessOverrides, McpRoleAccess } from "@/lib/roles";

export type MfaPolicy = "off" | "optional" | "required";

/** Workspace two-factor policy (super-admin global). Default "optional". */
export async function getMfaPolicy(): Promise<MfaPolicy> {
  const s = await readStored();
  return s.mfaPolicy === "off" || s.mfaPolicy === "required" ? s.mfaPolicy : "optional";
}

/** Set the workspace two-factor policy. */
export async function setMfaPolicy(policy: MfaPolicy): Promise<void> {
  // The DB is the only store for this now: requireUser() and the AppShell gate
  // both read it directly, so there is nothing to mirror anywhere.
  await mergeCredentials({ mfaPolicy: policy });
}

/** Per-role nav-section visibility overrides (Super Admin → Roles). Returns only
 * the stored differences from DEFAULT_ROLE_ACCESS; roleCanSee merges them. */
export async function getRoleAccess(): Promise<RoleAccessOverrides> {
  const s = await readStored();
  return s.roleAccess ?? {};
}
/** Replace the per-role section-visibility overrides. */
export async function setRoleAccess(access: RoleAccessOverrides): Promise<void> {
  // Replacing the whole roleAccess object is the intended semantics here, and a
  // shallow jsonb merge does exactly that while leaving sibling keys alone.
  await mergeCredentials({ roleAccess: access });
}

/** Per-role MCP-access overrides (Super Admin → Roles). Returns only the stored
 * differences from DEFAULT_MCP_ACCESS; roleCanUseMcp merges them. */
export async function getMcpRoleAccess(): Promise<McpRoleAccess> {
  const s = await readStored();
  return s.mcpRoleAccess ?? {};
}
/** Replace the per-role MCP-access overrides. */
export async function setMcpRoleAccess(access: McpRoleAccess): Promise<void> {
  await mergeCredentials({ mcpRoleAccess: access });
}

/** Whether a workspace-wide MCP API key is configured (stored credential or the
 * MCP_API_KEY env var). Returns only the boolean + source — never the key itself
 * — so the admin UI can show status without leaking a server-to-server secret. */
export async function getMcpApiKeyStatus(): Promise<{ configured: boolean; source: "stored" | "env" | null }> {
  const s = await readStored();
  if (s.mcpApiKey && String(s.mcpApiKey).trim()) return { configured: true, source: "stored" };
  if ((process.env.MCP_API_KEY || "").trim()) return { configured: true, source: "env" };
  return { configured: false, source: null };
}

/** Whether the MCP server is in read-only mode — its write tools are disabled. */
export async function getMcpReadOnly(): Promise<boolean> {
  const s = await readStored();
  return s.mcpReadOnly === true;
}
/** Toggle MCP read-only mode (admin-controlled). */
export async function setMcpReadOnly(readOnly: boolean): Promise<void> {
  await mergeCredentials({ mcpReadOnly: readOnly });
}
