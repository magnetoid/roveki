"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  RiExternalLinkLine,
  RiFileCopyLine,
  RiLoader4Line,
  RiPlugLine,
  RiPulseLine,
  RiSendPlaneLine,
  RiDownloadLine,
} from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Modal, ModalBody, ModalHeader } from "@/components/ui/modal";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Switch } from "@/components/ui/switch";
import { SharedGoogleMailbox } from "@/components/connectors/shared-google-mailbox";
// Type-only import — erased at compile time, no server code reaches the client bundle.
import type { ConnectorView } from "@/lib/connectors/registry";

const LIGHT_LABEL: Record<ConnectorView["light"], string> = {
  green: "Connected",
  red: "Connection failing",
  gray: "Not connected",
};

/** The widget/modal status light. */
export function StatusDot({ light }: { light: ConnectorView["light"] }) {
  const color =
    light === "green" ? "bg-emerald-500" : light === "red" ? "bg-red-500" : "bg-gray-300 dark:bg-gray-600";
  return <span title={LIGHT_LABEL[light]} className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${color}`} />;
}

interface TestResult {
  ok: boolean;
  latencyMs?: number;
  message?: string;
}

const inputCls =
  "w-full rounded-md border bg-background px-3 py-2 text-sm outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring";

/** One copy-paste resource row (webhook URL / embed snippet). */
function ResourceRow({ label, value, multiline }: { label: string; value: string; multiline?: boolean }) {
  return (
    <div>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <div className="mt-1 flex items-start gap-1.5">
        <code
          className={`min-w-0 flex-1 overflow-x-auto rounded-md border bg-muted/40 px-2 py-1.5 text-xs ${
            multiline ? "whitespace-pre-wrap break-all" : "whitespace-nowrap"
          }`}
        >
          {value}
        </code>
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          onClick={() => {
            navigator.clipboard?.writeText(value);
            toast.success("Copied");
          }}
        >
          <RiFileCopyLine className="size-3.5" />
          <span className="sr-only">Copy</span>
        </Button>
      </div>
    </div>
  );
}

export function ConnectorModal({
  connector,
  onClose,
  onUpdated,
}: {
  connector: ConnectorView;
  onClose: () => void;
  /** Re-fetches the connector list so the widget light + stats stay current. */
  onUpdated: () => Promise<void>;
}) {
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);
  const [writeEnabled, setWriteEnabled] = useState(connector.writeEnabled === true);
  const [writeBusy, setWriteBusy] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [emailTesting, setEmailTesting] = useState(false);
  const [confirmSave, setConfirmSave] = useState(false);
  const [confirmWrite, setConfirmWrite] = useState<boolean | null>(null);

  /** Master write switch (Omnisend tags/segments, or WordPress store-order create).
   * Posts to the connector's own write endpoint. */
  async function setWrite(enabled: boolean) {
    if (!connector.writeEndpoint) return;
    setWriteBusy(true);
    setWriteEnabled(enabled);
    try {
      const res = await fetch(connector.writeEndpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error ?? "Failed to update");
      }
      toast.success(enabled ? `${connector.name} write enabled` : `${connector.name} write disabled (read-only)`);
      await onUpdated();
      router.refresh();
    } catch (e) {
      setWriteEnabled(!enabled);
      toast.error(e instanceof Error ? e.message : "Failed to update");
    } finally {
      setWriteBusy(false);
    }
  }

  /** Open a time-boxed WordPress pairing window (ADR 0026). */
  async function pairPlugin() {
    setPairing(true);
    try {
      const res = await fetch("/api/connections/wp/pair", { method: "POST" });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error ?? "Failed to open pairing");
      }
      toast.success("Pairing open for 10 min — open the plugin’s Settings → Roveki CRM page (or reactivate it) to pair.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to open pairing");
    } finally {
      setPairing(false);
    }
  }

  /** Real send to the admin's own address — folded in from the legacy page. */
  async function sendTestEmail() {
    setEmailTesting(true);
    try {
      const res = await fetch("/api/settings/email/test", { method: "POST" });
      const d = (await res.json().catch(() => ({}))) as { to?: string; error?: string };
      if (!res.ok) throw new Error(d.error ?? "Test failed");
      toast.success("Test email sent", { description: `Check ${d.to ?? "your inbox"}.` });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Test failed");
    } finally {
      setEmailTesting(false);
    }
  }

  const hasInput = connector.fields.some((f) => (values[f.key] ?? "").trim());

  async function runTest() {
    setTesting(true);
    setResult(null);
    try {
      const res = await fetch(`/api/connectors/${encodeURIComponent(connector.id)}/test`, { method: "POST" });
      const d = (await res.json().catch(() => null)) as TestResult | null;
      setResult(d && typeof d.ok === "boolean" ? d : { ok: false, message: "Test failed." });
    } catch {
      setResult({ ok: false, message: "Test failed." });
    } finally {
      setTesting(false);
      await onUpdated();
      router.refresh();
    }
  }

  /** Explicitly clear one saved field (save() ignores blanks, so without this
   * a saved value could never be removed from the UI). */
  async function clearField(key: string) {
    try {
      const res = await fetch("/api/settings/credentials", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ [key]: "" }),
      });
      if (!res.ok) throw new Error("Clear failed");
      toast.success("Cleared");
      await onUpdated();
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Clear failed");
    }
  }

  async function save() {
    // Only non-empty trimmed fields — blanks never wipe saved values.
    const body: Record<string, string> = {};
    for (const f of connector.fields) {
      const v = (values[f.key] ?? "").trim();
      if (v) body[f.key] = v;
    }
    setSaving(true);
    try {
      if (Object.keys(body).length) {
        const res = await fetch("/api/settings/credentials", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          const d = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(d.error ?? "Save failed");
        }
        toast.success("Saved");
        setValues({});
      }
      // Run the test right away so the widget light reflects reality.
      await runTest();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  const busy = saving || testing;

  return (
    <>
    <Modal open onClose={onClose} size="4xl">
        <ModalHeader
          title={
            <span className="flex items-center gap-2">
              {connector.name}
              <StatusDot light={connector.light} />
            </span>
          }
          description={connector.description}
          onClose={onClose}
        />

        <ModalBody className="space-y-4">
          <section>
            <h3 className="text-sm font-semibold">How to connect</h3>
            <p className="mt-1 text-sm text-muted-foreground">{connector.guide.intro}</p>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
              {connector.guide.steps.map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ol>
            {connector.guide.docsUrl ? (
              <a
                href={connector.guide.docsUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-flex items-center gap-1 text-sm text-primary hover:underline"
              >
                {connector.guide.docsLabel ?? "Documentation"}
                <RiExternalLinkLine className="size-3.5" />
              </a>
            ) : null}
          </section>

          {connector.id === "imap" ? (
            <SharedGoogleMailbox
              onChanged={async () => {
                await onUpdated();
                router.refresh();
              }}
            />
          ) : null}

          {connector.fields.length ? (
            <section className="space-y-3">
              {connector.fields.map((field) => {
                const saved = connector.masked[field.key];
                return (
                  <div key={field.key}>
                    <label className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                      <span>
                        {field.label}
                        {field.required ? " *" : ""}
                      </span>
                      {saved ? (
                        <button
                          type="button"
                          onClick={() => clearField(field.key)}
                          className="text-[11px] font-normal text-muted-foreground underline-offset-2 hover:text-destructive hover:underline"
                          title="Remove the saved value"
                        >
                          Clear saved
                        </button>
                      ) : null}
                    </label>
                    <input
                      type={field.type === "password" ? "password" : "text"}
                      autoComplete="off"
                      value={values[field.key] ?? ""}
                      onChange={(e) => setValues((v) => ({ ...v, [field.key]: e.target.value }))}
                      placeholder={saved ? `Saved: ${saved}` : field.placeholder}
                      className={inputCls + " mt-1"}
                    />
                    {field.help ? <p className="mt-1 text-xs text-muted-foreground">{field.help}</p> : null}
                  </div>
                );
              })}
            </section>
          ) : null}

          {connector.resources.length ? (
            <section className="space-y-3">
              <h3 className="text-sm font-semibold">Paste these on the provider side</h3>
              {connector.resources.map((r) => (
                <ResourceRow key={r.label} label={r.label} value={r.value} multiline={r.multiline} />
              ))}
            </section>
          ) : null}

          {connector.writeEnabled !== null ? (
            <section className="flex items-center justify-between gap-3 rounded-md border bg-muted/30 px-3 py-2">
              <div className="min-w-0">
                <div className="text-sm font-medium">Enable write</div>
                <div className="text-xs text-muted-foreground">
                  {connector.id === "wordpress"
                    ? writeEnabled
                      ? "Staff can create pending orders in your store (customer pays by link). Nothing else in the store is ever changed."
                      : "Read-only — the CRM cannot create orders in your store."
                    : writeEnabled
                      ? "The CRM can push tags & segments. Pushes never touch subscriber consent."
                      : "Read-only — all pushes to Omnisend are blocked."}
                </div>
              </div>
              <Switch
                checked={writeEnabled}
                onCheckedChange={(v) => setConfirmWrite(v)}
                disabled={writeBusy || !connector.configured}
              />
            </section>
          ) : null}

          {connector.id === "wordpress" ? (
            <section className="flex items-center justify-between gap-3 rounded-md border bg-muted/30 px-3 py-2">
              <div className="min-w-0">
                <div className="text-sm font-medium">Download plugin</div>
                <div className="text-xs text-muted-foreground">
                  {connector.configured
                    ? "Ready-to-install .zip, wired to your site key."
                    : "Set a site key on the Live chat connector first."}
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!connector.configured}
                onClick={() => {
                  const a = document.createElement("a");
                  a.href = "/api/connectors/wordpress/plugin";
                  document.body.appendChild(a);
                  a.click();
                  a.remove();
                }}
              >
                <RiDownloadLine className="size-4" /> Download
              </Button>
            </section>
          ) : null}

          {connector.id === "wordpress" ? (
            <section className="flex items-center justify-between gap-3 rounded-md border bg-muted/30 px-3 py-2">
              <div className="min-w-0">
                <div className="text-sm font-medium">Pair / re-pair plugin</div>
                <div className="text-xs text-muted-foreground">
                  Opens a 10-minute window to hand the plugin a fresh signing secret — do this once after install, or to
                  rotate. The window closes the moment the secret is claimed. Required before the plugin can push signed
                  events or create orders.
                </div>
                {connector.pairing?.pairedAt ? (
                  <div className="mt-1 text-xs text-muted-foreground">
                    Secret claimed{connector.pairing.pairedIp ? " from IP " : " "}
                    <span className="font-medium text-foreground">{connector.pairing.pairedIp ?? "an unrecorded address"}</span>
                    {` on ${new Date(connector.pairing.pairedAt).toLocaleString()}`}
                    {connector.pairing.pairedFrom ? `, claiming to be ${connector.pairing.pairedFrom}` : ""}. The site name is
                    self-reported and can be faked — check the IP is your store&apos;s, and re-pair if it isn&apos;t.
                  </div>
                ) : null}
              </div>
              <Button type="button" variant="outline" size="sm" disabled={!connector.configured || pairing} onClick={pairPlugin}>
                {pairing ? "Opening…" : "Pair plugin"}
              </Button>
            </section>
          ) : null}

          {connector.id === "smtp" ? (
            <section className="flex items-center justify-between gap-3 rounded-md border bg-muted/30 px-3 py-2">
              <div className="min-w-0">
                <div className="text-sm font-medium">Send test email</div>
                <div className="text-xs text-muted-foreground">Sends a real message to your own address.</div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={sendTestEmail}
                disabled={emailTesting || !connector.configured}
              >
                {emailTesting ? <RiLoader4Line className="size-4 animate-spin" /> : <RiSendPlaneLine className="size-4" />}
                Send
              </Button>
            </section>
          ) : null}
        </ModalBody>

        <div className="space-y-2 border-t p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" onClick={runTest} disabled={busy}>
              {testing ? <RiLoader4Line className="size-4 animate-spin" /> : <RiPulseLine className="size-4" />}
              Test connection
            </Button>
            <Button size="sm" onClick={() => setConfirmSave(true)} disabled={busy || (!hasInput && !connector.configured)}>
              {saving ? <RiLoader4Line className="size-4 animate-spin" /> : <RiPlugLine className="size-4" />}
              Connect
            </Button>
          </div>
          {result ? (
            <p className={`text-sm ${result.ok ? "text-emerald-600" : "text-red-600"}`}>
              {result.ok ? "✓" : "✗"} {result.message ?? (result.ok ? "Connected" : "Failed")}
              {typeof result.latencyMs === "number" ? ` (${result.latencyMs} ms)` : ""}
            </p>
          ) : null}
        </div>
    </Modal>

    <ConfirmDialog
      open={confirmSave}
      title={`Save ${connector.name} settings?`}
      description={`This updates how the CRM connects to ${connector.name}, then re-tests the connection.`}
      confirmLabel="Save"
      onConfirm={save}
      onClose={() => setConfirmSave(false)}
    />
    <ConfirmDialog
      open={confirmWrite !== null}
      title={`Change ${connector.name} write access?`}
      description={
        connector.id === "wordpress"
          ? confirmWrite
            ? "Staff will be able to create pending orders in your live store (customers pay by link). Nothing else in the store is changed."
            : "The CRM will be blocked from creating orders in your store — read-only."
          : confirmWrite
            ? "Omnisend will be able to push tags & segments to your live audience (consent is never changed)."
            : "Omnisend pushes will be blocked — read-only."
      }
      confirmLabel={confirmWrite ? "Enable write" : "Set read-only"}
      onConfirm={async () => {
        if (confirmWrite !== null) await setWrite(confirmWrite);
      }}
      onClose={() => setConfirmWrite(null)}
    />
    </>
  );
}
