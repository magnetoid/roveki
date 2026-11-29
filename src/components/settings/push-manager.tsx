"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiCloseLine, RiExternalLinkLine, RiFileTextLine, RiKey2Line, RiLoader4Line, RiNotification3Line, RiNotificationBadgeLine, RiRefreshLine, RiSearchLine, RiSendPlaneLine, RiTeamLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { CopyButton } from "@/components/ui/copy-button";
import { cn } from "@/lib/utils";
import { formatRelative } from "@/lib/format";

interface Recent {
  id: number;
  title: string;
  target: string;
  sent: number;
  failed: number;
  createdAt: string | null;
}
interface Recipient {
  customerKey: string;
  name: string;
  email: string;
}
interface Props {
  configured: boolean;
  publicKey: string | null;
  subject: string;
  base: string;
  isAdmin: boolean;
  stats: { subscribers: number; linked: number };
  recent: Recent[];
}


function Code({ children, copy }: { children: string; copy?: boolean }) {
  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded-md border bg-muted/50 p-3 pr-20 text-xs leading-relaxed">
        <code>{children}</code>
      </pre>
      {copy ? (
        <div className="absolute right-2 top-2">
          <CopyButton text={children} />
        </div>
      ) : null}
    </div>
  );
}

function Card({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border bg-card p-5 shadow-sm">
      <h2 className="font-medium">{title}</h2>
      {desc ? <p className="mt-0.5 text-sm text-muted-foreground">{desc}</p> : null}
      <div className="mt-4">{children}</div>
    </section>
  );
}

export function PushManager({ configured, publicKey, subject, base, isAdmin, stats, recent }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [subj, setSubj] = useState(subject);

  // broadcast state
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [url, setUrl] = useState("");
  // "customer" is deliberately not offered: web-push sign-ups are anonymous by
  // design (see saveSubscription), so a customer-targeted send would silently
  // reach nobody. An option that always sends to zero people is worse than an
  // absent one — it reads as delivered.
  const [target, setTarget] = useState<"all" | "customer">("all");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Recipient[]>([]);
  const [selected, setSelected] = useState<Recipient | null>(null);
  const [sending, setSending] = useState(false);
  const [tplOpen, setTplOpen] = useState(false);
  const [tpls, setTpls] = useState<{ id?: number; name: string; subject?: string | null; body: string }[]>([]);
  const [confirmSend, setConfirmSend] = useState(false);
  const [confirmRegen, setConfirmRegen] = useState(false);

  const swUrl = `${base}/api/push/sw.js`;
  const scriptTag = `<script src="${base}/api/push/embed" data-sw="/roveki-push-sw.js" async></script>`;
  const buttonExample = `<button onclick="rovekiPush.subscribe()">🔔 Get stock alerts</button>`;

  async function generateKeys(force = false) {
    setBusy(true);
    try {
      const res = await fetch("/api/push/keys", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ force }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? "Failed");
      toast.success(force ? "Keys regenerated" : "Push enabled — VAPID keys created");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  async function saveSubject() {
    setBusy(true);
    try {
      const res = await fetch("/api/settings/credentials", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ vapidSubject: subj }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "Failed");
      toast.success("Contact subject saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  async function searchCustomers(q: string) {
    setQuery(q);
    if (q.trim().length < 2) return setResults([]);
    try {
      const res = await fetch(`/api/customers/search?q=${encodeURIComponent(q)}`);
      setResults((await res.json()).results ?? []);
    } catch {
      setResults([]);
    }
  }

  async function loadTemplates() {
    try {
      const res = await fetch("/api/templates?channel=push");
      const d = await res.json();
      setTpls((d.templates ?? []).filter((t: { enabled?: boolean }) => t.enabled !== false));
    } catch {
      setTpls([]);
    }
  }

  function requestSend() {
    if (!title.trim()) return toast.error("A title is required");
    if (target === "customer" && !selected) return toast.error("Pick a customer");
    if (target === "all") {
      setConfirmSend(true);
      return;
    }
    void send();
  }

  async function send() {
    setSending(true);
    try {
      const res = await fetch("/api/push/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title,
          body,
          url: url || undefined,
          target,
          customerKey: target === "customer" ? selected?.customerKey : undefined,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? "Send failed");
      toast.success(`Sent to ${d.sent}/${d.subscribers}`, { description: d.failed ? `${d.failed} failed (pruned)` : undefined });
      setTitle("");
      setBody("");
      setUrl("");
      setSelected(null);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Send failed");
    } finally {
      setSending(false);
    }
  }

  // ----- not configured: setup only -----
  if (!configured) {
    return (
      <Card title="Enable Web Push" desc="Generate a VAPID keypair to start collecting subscribers. The private key is stored securely and signs your push messages; the public key goes in the website snippet.">
        <div className="flex items-center gap-3 rounded-xl border border-dashed bg-muted/30 p-4">
          <RiNotification3Line className="size-5 text-muted-foreground" />
          <div className="flex-1 text-sm text-muted-foreground">Push is not set up yet.</div>
          {isAdmin ? (
            <Button onClick={() => generateKeys(false)} disabled={busy}>
              {busy ? <RiLoader4Line className="size-4 animate-spin" /> : <RiKey2Line className="size-4" />} Generate VAPID keys
            </Button>
          ) : (
            <span className="text-sm text-muted-foreground">Ask an admin to generate keys.</span>
          )}
        </div>
      </Card>
    );
  }

  // ----- configured -----
  return (
    <div className="space-y-5">
      {/* status + stats */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border bg-card p-4 shadow-sm">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <RiNotificationBadgeLine className="size-4 text-emerald-500" /> Status
          </div>
          <div className="mt-1 text-14p5 font-semibold text-emerald-600">Active</div>
        </div>
        <div className="rounded-xl border bg-card p-4 shadow-sm">
          <div className="text-sm text-muted-foreground">Subscribers</div>
          <div className="mt-1 text-19 leading-none font-semibold tracking-[-0.02em] tabular-nums">{stats.subscribers}</div>
        </div>
        <div className="rounded-xl border bg-card p-4 shadow-sm">
          <div className="text-sm text-muted-foreground">Identified</div>
          <div className="mt-1 text-19 leading-none font-semibold tracking-[-0.02em] tabular-nums">{stats.linked}</div>
          <div className="mt-1 text-xs text-muted-foreground">
            Browser sign-ups are anonymous. The sign-up page is public, so an email typed into it proves nothing —
            accepting one let anyone attach their own device to someone else&rsquo;s account.
          </div>
        </div>
      </div>

      {/* broadcast */}
      <Card title="Send a notification" desc="Goes to subscribers' browsers/devices instantly. Keep the title short; tapping it opens the URL.">
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {(["all"] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTarget(t)}
                className={cn(
                  "rounded-md border px-2.5 py-1 text-xs font-medium",
                  target === t ? "border-primary bg-primary/5" : "border-border text-muted-foreground hover:bg-muted/50",
                )}
              >
                {t === "all" ? `All subscribers (${stats.subscribers})` : "Specific customer"}
              </button>
            ))}
          </div>

          {target === "customer" ? (
            <div className="relative">
              {selected ? (
                <div className="flex items-center justify-between rounded-md border bg-muted/30 px-2.5 py-1.5 text-sm">
                  <span className="truncate">
                    {selected.name} <span className="text-muted-foreground">· {selected.email}</span>
                  </span>
                  <button onClick={() => setSelected(null)} className="text-muted-foreground hover:text-foreground">
                    <RiCloseLine className="size-3.5" />
                  </button>
                </div>
              ) : (
                <>
                  <RiSearchLine className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
                  <input
                    value={query}
                    onChange={(e) => searchCustomers(e.target.value)}
                    placeholder="Search customers…"
                    className="w-full rounded-lg border bg-background py-2 pl-8 pr-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                  {results.length ? (
                    <div className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-md border bg-popover shadow-lg">
                      {results.map((r) => (
                        <button
                          key={r.customerKey}
                          onClick={() => {
                            setSelected(r);
                            setResults([]);
                            setQuery("");
                          }}
                          className="block w-full px-3 py-2 text-left text-sm hover:bg-muted/50"
                        >
                          <div className="font-medium">{r.name}</div>
                          <div className="text-xs text-muted-foreground">{r.email}</div>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </>
              )}
            </div>
          ) : null}

          <div>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={80}
              placeholder="Title — e.g. Back in stock: Roveki"
              className="w-full rounded-lg border bg-background px-3 py-2 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
          <div>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={3}
              maxLength={180}
              placeholder="Message body (optional)"
              className="w-full resize-y rounded-lg border bg-background p-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <div className="relative">
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1 px-2 text-xs"
                  onClick={() => {
                    const next = !tplOpen;
                    setTplOpen(next);
                    if (next) loadTemplates();
                  }}
                >
                  <RiFileTextLine className="size-3.5" /> Templates
                </Button>
                {tplOpen ? (
                  <div className="absolute z-20 mt-1 max-h-56 w-60 overflow-y-auto rounded-md border bg-popover shadow-lg">
                    {tpls.length === 0 ? (
                      <div className="px-3 py-2 text-xs text-muted-foreground">No push templates yet.</div>
                    ) : (
                      tpls.map((t) => (
                        <button
                          key={t.id ?? t.name}
                          onClick={() => {
                            setBody(t.body);
                            if (t.subject) setTitle(t.subject);
                            setTplOpen(false);
                          }}
                          className="block w-full px-3 py-1.5 text-left text-xs hover:bg-muted/50"
                        >
                          {t.name}
                        </button>
                      ))
                    )}
                  </div>
                ) : null}
              </div>
              <input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="Link URL (optional) — https://yourstore.com/…"
                className="min-w-[220px] flex-1 rounded-lg border bg-background px-3 py-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <Button onClick={requestSend} disabled={sending || stats.subscribers === 0}>
              {sending ? <RiLoader4Line className="size-4 animate-spin" /> : <RiSendPlaneLine className="size-4" />} Send push
            </Button>
          </div>
          {stats.subscribers === 0 ? (
            <p className="text-xs text-muted-foreground">No subscribers yet — install the snippet below, then opt in from your site.</p>
          ) : null}
        </div>
      </Card>

      {/* install */}
      <Card title="Install on your website" desc="Two steps on your storefront. Add these once; works on Android & desktop Chrome/Firefox/Edge. (iOS requires the site added to the Home Screen.)">
        <ol className="space-y-4 text-sm">
          <li>
            <div className="mb-1.5 font-medium">1. Host the service worker at your site root</div>
            <p className="mb-2 text-muted-foreground">
              Save this file as <code className="rounded bg-muted px-1">roveki-push-sw.js</code> in your website root, so it loads at{" "}
              <code className="rounded bg-muted px-1">https://yourstore.com/roveki-push-sw.js</code>. Copy it from:
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <a href={swUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
                {swUrl} <RiExternalLinkLine className="size-3.5" />
              </a>
              <CopyButton text={swUrl} label="Copy URL" />
            </div>
          </li>
          <li>
            <div className="mb-1.5 font-medium">2. Add the opt-in snippet (after your tracking snippet)</div>
            <Code copy>{scriptTag}</Code>
            <p className="mt-2 text-muted-foreground">
              It soft-asks on the visitor&apos;s first click. To trigger from your own button instead:
            </p>
            <div className="mt-1">
              <Code copy>{buttonExample}</Code>
            </div>
          </li>
        </ol>
      </Card>

      {/* keys / contact */}
      <Card title="VAPID & contact" desc="The public key is embedded in your snippet; the private key is kept secret. The subject is a contact URL push services may use to reach you.">
        <div className="space-y-3">
          <div>
            <label className="text-xs font-medium text-muted-foreground">Public key</label>
            <div className="mt-1 flex items-center gap-2">
              <code className="flex-1 truncate rounded-md border bg-muted/50 px-3 py-2 text-xs">{publicKey}</code>
              {publicKey ? <CopyButton text={publicKey} /> : null}
            </div>
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground">Contact subject (mailto: or https:)</label>
            <div className="mt-1 flex items-center gap-2">
              <input
                value={subj}
                onChange={(e) => setSubj(e.target.value)}
                disabled={!isAdmin}
                placeholder="mailto:you@company.com"
                className="flex-1 rounded-lg border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
              />
              {isAdmin ? (
                <Button variant="outline" size="sm" onClick={saveSubject} disabled={busy}>
                  Save
                </Button>
              ) : null}
            </div>
          </div>
          {isAdmin ? (
            <button
              onClick={() => setConfirmRegen(true)}
              disabled={busy}
              className="inline-flex items-center gap-1 text-xs text-rose-600 hover:underline disabled:opacity-50"
            >
              <RiRefreshLine className="size-3.5" /> Regenerate keys (invalidates all subscriptions)
            </button>
          ) : null}
        </div>
      </Card>

      {/* recent sends */}
      {recent.length ? (
        <Card title="Recent sends">
          <div className="overflow-x-auto">
            <table className="w-full text-13">
              <thead>
                <tr className="border-b bg-muted/40 text-left text-11 font-semibold uppercase tracking-[0.07em] text-muted-foreground">
                  <th className="py-2 pr-3">Title</th>
                  <th className="py-2 pr-3">Target</th>
                  <th className="py-2 pr-3 text-right">Sent</th>
                  <th className="py-2 pr-3 text-right">Failed</th>
                  <th className="py-2">When</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((r) => (
                  <tr key={r.id} className="border-b last:border-0">
                    <td className="py-2 pr-3 font-medium">{r.title}</td>
                    <td className="py-2 pr-3 text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <RiTeamLine className="size-3" /> {r.target}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{r.sent}</td>
                    <td className="py-2 pr-3 text-right tabular-nums text-muted-foreground">{r.failed}</td>
                    <td suppressHydrationWarning className="py-2 text-muted-foreground">{r.createdAt ? formatRelative(r.createdAt) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {/* confirmations */}
      <ConfirmDialog
        open={confirmSend}
        title="Send to all subscribers?"
        description={`Send this push to all ${stats.subscribers} subscriber${stats.subscribers === 1 ? "" : "s"}?`}
        confirmLabel="Send"
        onConfirm={send}
        onClose={() => setConfirmSend(false)}
      />
      <ConfirmDialog
        open={confirmRegen}
        title="Regenerate VAPID keys?"
        description="This invalidates EVERY existing subscription — visitors must opt in again."
        confirmLabel="Regenerate"
        destructive
        onConfirm={() => generateKeys(true)}
        onClose={() => setConfirmRegen(false)}
      />
    </div>
  );
}
