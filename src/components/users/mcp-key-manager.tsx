"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiFileCopyLine, RiKey2Line, RiLoader4Line, RiCodeSSlashLine, RiExternalLinkLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { buildConnect } from "@/lib/mcp/client-config";

/** Personal MCP key controls on Settings → Account. The full key is shown only
 * right after generation — copy it then; afterwards only the masked tail shows.
 * Generating/rotating also reveals one-click install links + ready-to-paste
 * configs (the token is embedded, so they only appear while the fresh key is on
 * screen). */
export function McpKeyManager({
  maskedKey,
  connectUrl,
  readOnly,
  canManage,
  canUseMcp = true,
}: {
  maskedKey: string | null;
  connectUrl: string;
  readOnly: boolean;
  canManage: boolean;
  /** False when this user's level isn't allowed to connect MCP (Super Admin → Roles). */
  canUseMcp?: boolean;
}) {
  const router = useRouter();
  const [freshKey, setFreshKey] = useState<string | null>(null);
  const [busy, setBusy] = useState<"generate" | "revoke" | null>(null);
  const [ro, setRo] = useState(readOnly);
  const [togglingRo, setTogglingRo] = useState(false);
  const [confirmRo, setConfirmRo] = useState<boolean | null>(null);

  async function toggleReadOnly(next: boolean) {
    setTogglingRo(true);
    const prev = ro;
    setRo(next); // optimistic
    try {
      const res = await fetch("/api/settings/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ readOnly: next }),
      });
      if (!res.ok) throw new Error();
      toast.success(next ? "MCP server set to read-only." : "MCP writes enabled.");
      router.refresh();
    } catch {
      setRo(prev); // revert
      toast.error("Could not update MCP mode.");
    } finally {
      setTogglingRo(false);
    }
  }

  async function generate() {
    setBusy("generate");
    try {
      const res = await fetch("/api/users/me/mcp-key", { method: "POST" });
      const d = (await res.json().catch(() => ({}))) as { key?: string; error?: string };
      if (!res.ok || !d.key) throw new Error(d.error ?? "Could not generate a key");
      setFreshKey(d.key);
      toast.success(maskedKey ? "Key rotated — the old one stopped working." : "MCP key generated.");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not generate a key");
    } finally {
      setBusy(null);
    }
  }

  async function revoke() {
    setBusy("revoke");
    try {
      const res = await fetch("/api/users/me/mcp-key", { method: "DELETE" });
      if (!res.ok) throw new Error("Could not revoke the key");
      setFreshKey(null);
      toast.success("MCP key revoked.");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not revoke the key");
    } finally {
      setBusy(null);
    }
  }

  function copy(text: string, what: string) {
    void navigator.clipboard.writeText(text).then(
      () => toast.success(`${what} copied.`),
      () => toast.error("Copy failed — select and copy manually."),
    );
  }

  /** The CURRENT token: the fresh key while it's on screen, else the stored key
   * via the owner-only (audited) reveal endpoint. */
  async function currentKey(): Promise<string | null> {
    if (freshKey) return freshKey;
    try {
      const res = await fetch("/api/users/me/mcp-key");
      const d = (await res.json().catch(() => ({}))) as { key?: string };
      return res.ok && d.key ? d.key : null;
    } catch {
      return null;
    }
  }

  const [copying, setCopying] = useState(false);
  async function copyWithCurrentToken(kind: "config" | "command") {
    setCopying(true);
    try {
      const key = await currentKey();
      if (!key) {
        toast.error("No key yet — generate one first.");
        return;
      }
      const c = buildConnect(connectUrl, key);
      copy(
        kind === "config" ? c.claudeDesktop : c.claudeCode,
        kind === "config" ? "Connection config (with your token)" : "Claude Code command (with your token)",
      );
    } finally {
      setCopying(false);
    }
  }

  const conn = freshKey ? buildConnect(connectUrl, freshKey) : null;

  return (
    <div className="space-y-3 text-sm">
      {!canUseMcp ? (
        <div className="rounded-md border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-400">
          Your user level isn&apos;t currently allowed to connect a personal MCP key. An admin controls this under Super
          Admin → Roles → MCP server access. You can still generate a key, but it won&apos;t connect until access is granted.
        </div>
      ) : null}
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted-foreground">Connect URL</span>
        <span className="flex min-w-0 items-center gap-1.5">
          <code className="truncate rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{connectUrl}</code>
          <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => copy(connectUrl, "URL")} aria-label="Copy URL">
            <RiFileCopyLine className="size-3.5" />
          </button>
        </span>
      </div>

      <div className="flex items-center justify-between gap-3 rounded-md border bg-muted/30 p-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 font-medium">
            <RiKey2Line className="size-3.5 text-muted-foreground" /> Read-only mode
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {ro
              ? "Clients can read the CRM but can’t create notes, tasks or tags."
              : "Clients can read and write (create notes, tasks and tags)."}{" "}
            Applies to every MCP key.{canManage ? "" : " Set by an admin."}
          </p>
        </div>
        <Switch
          checked={ro}
          disabled={!canManage || togglingRo}
          onCheckedChange={(v) => setConfirmRo(v)}
          aria-label="MCP read-only mode"
        />
      </div>

      {freshKey ? (
        <div className="space-y-1.5 rounded-md border border-amber-400/40 bg-amber-500/10 p-3">
          <div className="text-xs font-medium text-amber-700 dark:text-amber-400">
            Copy this key now — it won’t be shown again.
          </div>
          <div className="flex items-center gap-1.5">
            <code className="min-w-0 flex-1 truncate rounded bg-background px-1.5 py-1 font-mono text-xs">{freshKey}</code>
            <Button variant="outline" size="xs" onClick={() => copy(freshKey, "Key")}>
              <RiFileCopyLine className="size-3.5" /> Copy
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">Your key</span>
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{maskedKey ?? "none yet"}</code>
        </div>
      )}

      {/* One-click / copy-paste connect — only while a fresh key is on screen, so
          the token is embedded exactly once (never re-fetched or persisted client-side). */}
      {conn ? (
        <div className="space-y-2.5 rounded-md border bg-card p-3">
          <div className="text-xs font-semibold">Connect your AI client — pick one</div>

          <div className="flex flex-wrap gap-2">
            <a
              href={conn.cursor}
              className="inline-flex items-center gap-1.5 rounded-md border bg-background px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-muted"
            >
              <RiExternalLinkLine className="size-3.5" /> Add to Cursor
            </a>
            <a
              href={conn.vscode}
              className="inline-flex items-center gap-1.5 rounded-md border bg-background px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-muted"
            >
              <RiExternalLinkLine className="size-3.5" /> Add to VS Code
            </a>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <RiCodeSSlashLine className="size-3.5" /> Claude Code (terminal)
              </span>
              <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => copy(conn.claudeCode, "Command")} aria-label="Copy command">
                <RiFileCopyLine className="size-3.5" />
              </button>
            </div>
            <code className="block overflow-x-auto whitespace-pre rounded bg-muted px-2 py-1.5 font-mono text-[11px]">{conn.claudeCode}</code>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">Claude Desktop / any client (config file)</span>
              <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => copy(conn.claudeDesktop, "Config")} aria-label="Copy config">
                <RiFileCopyLine className="size-3.5" />
              </button>
            </div>
            <pre className="max-h-40 overflow-auto rounded bg-muted px-2 py-1.5 font-mono text-[11px] leading-snug">{conn.claudeDesktop}</pre>
          </div>
        </div>
      ) : maskedKey ? (
        <div className="space-y-2 rounded-md border border-dashed bg-muted/20 px-3 py-2.5">
          <p className="text-xs text-muted-foreground">
            Copy a ready-to-paste connection with your CURRENT token — no need to rotate. (One-click install links for
            Cursor / VS Code appear right after generating or rotating a key.)
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="xs" variant="outline" disabled={copying} onClick={() => copyWithCurrentToken("config")}>
              {copying ? <RiLoader4Line className="size-3.5 animate-spin" /> : <RiFileCopyLine className="size-3.5" />}
              Copy connection config
            </Button>
            <Button size="xs" variant="outline" disabled={copying} onClick={() => copyWithCurrentToken("command")}>
              <RiCodeSSlashLine className="size-3.5" /> Copy Claude Code command
            </Button>
          </div>
        </div>
      ) : null}

      <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" onClick={generate} disabled={busy !== null}>
          {busy === "generate" ? <RiLoader4Line className="size-3.5 animate-spin" /> : <RiKey2Line className="size-3.5" />}
          {maskedKey || freshKey ? "Rotate key" : "Generate key"}
        </Button>
        {maskedKey || freshKey ? (
          <Button size="sm" variant="ghost" className="text-destructive hover:bg-destructive/10" onClick={revoke} disabled={busy !== null}>
            {busy === "revoke" ? <RiLoader4Line className="size-3.5 animate-spin" /> : null}
            Revoke
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        Your key is the Bearer token for the CRM&apos;s MCP server. Rotating or revoking only affects your key —
        teammates keep theirs.
      </p>

      <ConfirmDialog
        open={confirmRo !== null}
        title="Change MCP access?"
        description={
          confirmRo
            ? "Connected AI clients will be read-only — they can't create notes, tasks or tags."
            : "Connected AI clients will be able to WRITE — create notes, tasks and tags on your CRM."
        }
        confirmLabel={confirmRo ? "Set read-only" : "Allow writes"}
        onConfirm={async () => {
          if (confirmRo !== null) await toggleReadOnly(confirmRo);
        }}
        onClose={() => setConfirmRo(null)}
      />
    </div>
  );
}
