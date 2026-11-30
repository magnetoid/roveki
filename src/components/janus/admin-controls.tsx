"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { CopyButton } from "@/components/ui/copy-button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { KeyRoundIcon, LoaderCircleIcon } from "lucide-react";

async function post(url: string, body?: unknown, method = "POST"): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  try {
    const res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { ok: res.ok, data: (await res.json().catch(() => ({}))) as Record<string, unknown> };
  } catch {
    return { ok: false, data: { error: "Could not reach the server." } };
  }
}

/** Generate, replace or revoke Janus's key. The key is shown once, here, and
 * nowhere else afterwards: only its hash is kept. */
export function JanusKeyControl({ configured }: { configured: boolean }) {
  const router = useRouter();
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<"replace" | "revoke" | null>(null);

  async function generate() {
    setBusy(true);
    const r = await post("/api/janus/key");
    setBusy(false);
    setConfirm(null);
    if (!r.ok || typeof r.data.key !== "string") return void toast.error(String(r.data.error ?? "Could not generate a key."));
    setKey(r.data.key);
    router.refresh();
  }
  async function revoke() {
    setBusy(true);
    const r = await post("/api/janus/key", undefined, "DELETE");
    setBusy(false);
    setConfirm(null);
    if (!r.ok) return void toast.error(String(r.data.error ?? "Could not revoke the key."));
    setKey(null);
    toast.success("Key revoked. Janus can no longer get in.");
    router.refresh();
  }

  return (
    <div className="space-y-3">
      {key ? (
        <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
          <p className="text-sm font-medium">Copy this key now. It will not be shown again.</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded bg-background px-2 py-1.5 font-mono text-xs">{key}</code>
            <CopyButton text={key} />
          </div>
          <p className="text-xs text-muted-foreground">Give it to Janus as ROVEKI_MCP_TOKEN, then restart Janus.</p>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={() => (configured ? setConfirm("replace") : generate())}>
          {busy ? <LoaderCircleIcon className="animate-spin" /> : <KeyRoundIcon />} {configured ? "Replace the key" : "Generate a key"}
        </Button>
        {configured ? (
          <Button variant="destructive" size="sm" disabled={busy} onClick={() => setConfirm("revoke")}>
            Revoke
          </Button>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirm === "replace"}
        title="Replace Janus's key?"
        description="The current key stops working at once. Janus cannot get in until it is given the new one and restarted."
        confirmLabel="Replace"
        destructive
        onConfirm={generate}
        onClose={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === "revoke"}
        title="Revoke Janus's key?"
        description="Janus's door into Roveki shuts until you generate a new key."
        confirmLabel="Revoke"
        destructive
        onConfirm={revoke}
        onClose={() => setConfirm(null)}
      />
    </div>
  );
}

/** One switch that saves itself. `confirmWhen` names the direction that needs a
 * second look before it is applied. */
export function JanusSwitch({
  field,
  initial,
  label,
  hint,
  confirmWhen,
  confirmTitle,
  confirmBody,
}: {
  field: "readOnly" | "routinesEnabled";
  initial: boolean;
  label: string;
  hint: string;
  confirmWhen?: boolean;
  confirmTitle?: string;
  confirmBody?: string;
}) {
  const router = useRouter();
  const [on, setOn] = useState(initial);
  const [pending, setPending] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  async function apply(next: boolean) {
    setBusy(true);
    const r = await post("/api/janus/settings", { [field]: next });
    setBusy(false);
    setPending(null);
    if (!r.ok) return void toast.error(String(r.data.error ?? "Could not save."));
    setOn(next);
    toast.success("Saved");
    router.refresh();
  }

  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <div className="text-sm font-medium">{label}</div>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
      <Switch
        checked={on}
        disabled={busy}
        aria-label={label}
        onCheckedChange={(next: boolean) => (confirmWhen !== undefined && next === confirmWhen ? setPending(next) : void apply(next))}
      />
      <ConfirmDialog
        open={pending !== null}
        title={confirmTitle ?? "Are you sure?"}
        description={confirmBody ?? ""}
        confirmLabel="Yes"
        onConfirm={() => apply(pending as boolean)}
        onClose={() => setPending(null)}
      />
    </div>
  );
}

/** Where Janus's own API is, and the key for it. The key is write-only: it can
 * be set or cleared here, and is never sent back to the browser. */
export function JanusConnectionForm({ url, apiKeySet }: { url: string | null; apiKeySet: boolean }) {
  const router = useRouter();
  const [address, setAddress] = useState(url ?? "");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    const r = await post("/api/janus/settings", { url: address, ...(apiKey.trim() ? { apiKey } : {}) });
    setBusy(false);
    if (!r.ok) return void toast.error(String(r.data.error ?? "Could not save the connection."));
    setApiKey("");
    toast.success("Connection saved");
    router.refresh();
  }

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="janus-url">Janus&apos;s address</Label>
        <Input id="janus-url" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="http://janus:8642" autoComplete="off" />
        <p className="text-xs text-muted-foreground">Where Janus listens on the private network between the two services.</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="janus-api-key">Janus&apos;s API key</Label>
        <Input
          id="janus-api-key"
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={apiKeySet ? "A key is saved. Type a new one to replace it." : "The API_SERVER_KEY Janus was started with"}
          autoComplete="new-password"
        />
        <p className="text-xs text-muted-foreground">Lets Roveki wake Janus. It is stored, never shown again.</p>
      </div>
      <Button size="sm" disabled={busy} onClick={save}>
        {busy ? <LoaderCircleIcon className="animate-spin" /> : null} Save connection
      </Button>
    </div>
  );
}
