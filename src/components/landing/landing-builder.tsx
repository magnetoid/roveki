"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  RiArrowLeftLine,
  RiCheckLine,
  RiPencilLine,
  RiLoader4Line,
  RiPaletteLine,
  RiFileTextLine,
  RiGlobalLine,
  RiSendPlaneLine,
  RiEyeLine,
  RiDashboardLine,
  RiExternalLinkLine,
  type RemixiconComponentType,
} from "@/lib/icons/remix-shim";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { SLUG_RE, normalizeSlug, DEFAULT_FORM_CONFIG, type LandingSeo, type LandingFormConfig } from "@/lib/landing/types";
import type { LandingPage } from "@/db/schema";

type SectionKey = "content" | "form" | "seo" | "publish";

/**
 * Full-screen landing-page builder: a left checklist (Content → Lead form →
 * SEO → Publish) whose ticks mirror what the publish endpoint requires, and a
 * right panel that edits the active section. Edits PATCH the page incrementally;
 * the design itself lives in the GrapesJS designer (linked from Content).
 */
export function LandingBuilder({
  page,
  publicBase,
  canPublish,
}: {
  page: LandingPage;
  publicBase: string;
  canPublish: boolean;
}) {
  const router = useRouter();
  const id = page.id;

  const [name, setName] = useState(page.name);
  const [editingName, setEditingName] = useState(false);
  const [slug, setSlug] = useState(page.slug);
  const [slugError, setSlugError] = useState<string | null>(null);
  const [seo, setSeo] = useState<LandingSeo>(page.seo ?? {});
  const [form, setForm] = useState<LandingFormConfig>(page.form ?? DEFAULT_FORM_CONFIG);

  const [active, setActive] = useState<SectionKey>("content");
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [touched, setTouched] = useState(false);

  const hasDesign = page.html.trim().length > 0;
  const slugValid = SLUG_RE.test(slug);

  // Coarse unsaved-work guard (fields autosave, but a mid-edit close is caught).
  useEffect(() => {
    if (!touched) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [touched]);

  async function save(patch: Record<string, unknown>): Promise<boolean> {
    setSaving(true);
    setSlugError(null);
    try {
      const res = await fetch(`/api/landing-pages/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        if ("slug" in patch) setSlugError(d.error ?? "That URL is taken");
        else toast.error(d.error ?? "Couldn't save");
        return false;
      }
      setSavedAt(Date.now());
      return true;
    } finally {
      setSaving(false);
    }
  }

  const green = {
    content: hasDesign,
    form: !form.enabled || form.consentText.trim().length > 0,
    seo: Boolean(seo.title?.trim()),
    publish: hasDesign && slugValid && !slugError,
  };
  const canPublishNow = green.content && slugValid && !slugError;

  const SECTIONS: { key: SectionKey; label: string; icon: RemixiconComponentType; done: boolean; optional?: boolean }[] = [
    { key: "content", label: "Content", icon: RiPaletteLine, done: green.content },
    { key: "form", label: "Lead form", icon: RiFileTextLine, done: green.form },
    { key: "seo", label: "SEO", icon: RiGlobalLine, done: green.seo, optional: true },
    { key: "publish", label: "Publish", icon: RiSendPlaneLine, done: page.status === "published" },
  ];

  async function publish() {
    if (!canPublishNow) {
      toast.error(hasDesign ? "Fix the page URL first" : "Design the page before publishing");
      return;
    }
    setPublishing(true);
    try {
      // Make sure the latest name/slug/seo/form are saved before going live.
      const ok = await save({ name, slug, seo, form });
      if (!ok) return;
      const res = await fetch(`/api/landing-pages/${id}/publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "publish" }),
      });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !d.ok) {
        toast.error(d.error ?? "Couldn't publish");
        return;
      }
      toast.success("Page published");
      router.push(`/landing-pages/${id}`);
    } finally {
      setPublishing(false);
    }
  }

  const savedLabel = saving ? "Saving…" : savedAt ? "Saved" : "";
  const liveUrl = publicBase ? `${publicBase}/p/${slug}` : `/p/${slug}`;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background" onPointerDownCapture={() => setTouched(true)}>
      <header className="flex h-12 shrink-0 items-center gap-3 border-b px-4">
        <Link href="/landing-pages" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <RiArrowLeftLine className="size-4" /> <span className="hidden sm:inline">All pages</span>
        </Link>
        <div className="mx-1 h-5 w-px bg-border" />
        {editingName ? (
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => {
              setEditingName(false);
              const next = name.trim();
              if (next && next !== page.name) void save({ name: next });
              else setName(page.name);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              if (e.key === "Escape") {
                setName(page.name);
                setEditingName(false);
              }
            }}
            className="min-w-0 flex-1 rounded-md border bg-background px-2 py-1 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring sm:max-w-sm"
          />
        ) : (
          <button type="button" onClick={() => setEditingName(true)} className="group inline-flex min-w-0 items-center gap-1.5 truncate text-sm font-semibold" title="Rename page">
            <span className="truncate">{name}</span>
            <RiPencilLine className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
          </button>
        )}
        <span className="ml-auto flex items-center gap-3 text-xs text-muted-foreground">
          {savedLabel ? (
            <span className="inline-flex items-center gap-1">
              {saving ? <RiLoader4Line className="size-3.5 animate-spin" /> : <RiCheckLine className="size-3.5 text-emerald-500" />}
              {savedLabel}
            </span>
          ) : null}
          <Link href={`/landing-pages/${id}`} className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 font-medium transition-colors hover:bg-accent hover:text-foreground" title="Submissions, settings, stats">
            <RiDashboardLine className="size-3.5" /> <span className="hidden sm:inline">Overview</span>
          </Link>
          <span className="rounded-full bg-muted px-2 py-0.5 font-medium capitalize">{page.status}</span>
        </span>
      </header>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <nav className="shrink-0 border-b p-3 md:w-64 md:overflow-y-auto md:border-b-0 md:border-r">
          <ul className="flex gap-2 md:flex-col md:gap-1">
            {SECTIONS.map((s, i) => (
              <li key={s.key} className="flex-1 md:flex-none">
                <button
                  type="button"
                  onClick={() => setActive(s.key)}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors",
                    active === s.key ? "bg-primary/10 text-foreground" : "text-muted-foreground hover:bg-muted/60",
                  )}
                >
                  <span
                    className={cn(
                      "flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold",
                      s.done ? "border-emerald-500 bg-emerald-500 text-white" : "border-muted-foreground/30 text-muted-foreground",
                    )}
                  >
                    {s.done ? <RiCheckLine className="size-3.5" /> : i + 1}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-medium">{s.label}</span>
                  {s.optional && !s.done ? <span className="hidden text-[10px] text-muted-foreground md:inline">optional</span> : null}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-2xl space-y-5 p-5 md:p-8">
            {active === "content" ? (
              <Section title="The page" hint="Design the page in the visual editor. Everything else here just wraps around it.">
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" render={<Link href={`/landing-pages/${id}/design`} />}>
                    <RiPaletteLine className="size-4" /> {hasDesign ? "Edit in designer" : "Open the designer"}
                  </Button>
                </div>
                {hasDesign ? (
                  <div className="overflow-hidden rounded-lg border">
                    <div className="flex items-center gap-1.5 border-b bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">
                      <RiEyeLine className="size-3.5" /> Preview
                    </div>
                    <iframe title="Landing preview" sandbox="allow-same-origin" srcDoc={`<style>${page.css}</style>${page.html}`} className="h-96 w-full bg-white" />
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">Nothing designed yet — open the designer to build the page.</div>
                )}
              </Section>
            ) : null}

            {active === "form" ? (
              <Section title="Lead capture" hint="When on, the page shows a form (name, email, phone, company, message + a consent tick). Submissions become contacts.">
                <label className="flex items-center justify-between gap-2 rounded-lg border p-3 text-sm">
                  <span className="font-medium">Show a lead form</span>
                  <Switch checked={form.enabled} onCheckedChange={(v) => { const f = { ...form, enabled: v }; setForm(f); void save({ form: f }); }} />
                </label>
                {form.enabled ? (
                  <div className="space-y-3">
                    <Field label="Tag applied on submit" hint="Tags the new contact — a “tag added” automation can pick it up.">
                      <Input value={form.tag} onChange={(e) => setForm({ ...form, tag: e.target.value })} onBlur={() => save({ form })} placeholder={`Landing: ${name}`} />
                    </Field>
                    <Field label="Consent checkbox text">
                      <Input value={form.consentText} onChange={(e) => setForm({ ...form, consentText: e.target.value })} onBlur={() => save({ form })} />
                    </Field>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={form.consentRequired} onChange={(e) => { const f = { ...form, consentRequired: e.target.checked }; setForm(f); void save({ form: f }); }} />
                      Consent is required to submit
                    </label>
                    <Field label="Success message" hint="Shown after a successful submit (unless a redirect is set).">
                      <Input value={form.successMessage} onChange={(e) => setForm({ ...form, successMessage: e.target.value })} onBlur={() => save({ form })} />
                    </Field>
                    <Field label="Redirect URL (optional)">
                      <Input value={form.redirectUrl ?? ""} onChange={(e) => setForm({ ...form, redirectUrl: e.target.value })} onBlur={() => save({ form })} placeholder="https://…" />
                    </Field>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={form.notify === "staff"} onChange={(e) => { const f = { ...form, notify: (e.target.checked ? "staff" : "none") as "staff" | "none" }; setForm(f); void save({ form: f }); }} />
                      Notify staff of new leads
                    </label>
                  </div>
                ) : (
                  <p className="rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground">The form is off — this page just shows content, with no lead capture.</p>
                )}
              </Section>
            ) : null}

            {active === "seo" ? (
              <Section title="Search & social" hint="How the page looks in Google results and when shared. Optional, but a good title helps.">
                <Field label="Title">
                  <Input value={seo.title ?? ""} onChange={(e) => setSeo({ ...seo, title: e.target.value })} onBlur={() => save({ seo })} placeholder={name} maxLength={120} />
                </Field>
                <Field label="Description">
                  <Input value={seo.description ?? ""} onChange={(e) => setSeo({ ...seo, description: e.target.value })} onBlur={() => save({ seo })} maxLength={200} />
                </Field>
                <Field label="Social image URL">
                  <Input value={seo.ogImage ?? ""} onChange={(e) => setSeo({ ...seo, ogImage: e.target.value })} onBlur={() => save({ seo })} placeholder="https://…" />
                </Field>
              </Section>
            ) : null}

            {active === "publish" ? (
              <Section title="Go live" hint="Set the public web address, then publish. You can unpublish any time.">
                <Field label="Page URL" hint="Lowercase letters, numbers and hyphens.">
                  <div className="flex items-center gap-1.5">
                    <span className="shrink-0 text-xs text-muted-foreground">{publicBase || ""}/p/</span>
                    <Input
                      value={slug}
                      onChange={(e) => setSlug(e.target.value)}
                      onBlur={() => {
                        const s = normalizeSlug(slug);
                        setSlug(s);
                        if (s && s !== page.slug) void save({ slug: s });
                        else if (!s) setSlugError("A URL is required");
                      }}
                      className="font-mono"
                      maxLength={64}
                    />
                  </div>
                </Field>
                {slugError ? <p className="text-xs text-rose-600">{slugError}</p> : slugValid ? <p className="truncate text-xs text-muted-foreground">Live at {liveUrl}</p> : null}

                <ul className="space-y-1.5 rounded-lg border p-3 text-sm">
                  <Check ok={green.content} label="Page has content" />
                  <Check ok={slugValid && !slugError} label="Valid, available URL" />
                </ul>
              </Section>
            ) : null}
          </div>
        </div>
      </div>

      <footer className="flex shrink-0 flex-wrap items-center gap-3 border-t bg-background/95 px-4 py-3">
        <div className="text-sm">
          {canPublishNow ? (
            <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
              <RiCheckLine className="size-4" /> Ready to publish
            </span>
          ) : (
            <span className="text-muted-foreground">{!hasDesign ? "Design the page to continue" : "Set a valid URL to publish"}</span>
          )}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Link href={`/landing-pages/${id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <RiExternalLinkLine className="size-4" /> <span className="hidden sm:inline">Overview</span>
          </Link>
          {canPublish ? (
            <Button onClick={publish} disabled={!canPublishNow || publishing}>
              {publishing ? <RiLoader4Line className="size-4 animate-spin" /> : <RiSendPlaneLine className="size-4" />}
              Publish
            </Button>
          ) : (
            <span className="text-xs text-muted-foreground">Only managers can publish</span>
          )}
        </div>
      </footer>
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-3">
      <div>
        <h2 className="font-heading text-lg font-semibold tracking-tight">{title}</h2>
        {hint ? <p className="mt-1 text-sm text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <label className="block text-sm font-medium">{label}</label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function Check({ ok, label }: { ok: boolean; label: string }) {
  return (
    <li className="flex items-center gap-2">
      <span className={cn("flex size-4 items-center justify-center rounded-full text-white", ok ? "bg-emerald-500" : "bg-muted-foreground/30")}>
        {ok ? <RiCheckLine className="size-3" /> : null}
      </span>
      <span className={ok ? "" : "text-muted-foreground"}>{label}</span>
    </li>
  );
}
