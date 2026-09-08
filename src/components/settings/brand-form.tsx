"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiLoader4Line, RiSaveLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { BrandProfile } from "@/lib/brand";

const textareaCls =
  "w-full resize-y rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function BrandForm({ initial }: { initial: BrandProfile }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [name, setName] = useState(initial.name ?? "");
  const [tagline, setTagline] = useState(initial.tagline ?? "");
  const [website, setWebsite] = useState(initial.website ?? "");
  const [description, setDescription] = useState(initial.description ?? "");
  const [toneOfVoice, setToneOfVoice] = useState(initial.toneOfVoice ?? "");
  const [audience, setAudience] = useState(initial.audience ?? "");
  const [sellingPoints, setSellingPoints] = useState(initial.sellingPoints ?? "");
  const [guardrails, setGuardrails] = useState(initial.guardrails ?? "");

  function save() {
    start(async () => {
      try {
        const res = await fetch("/api/brand", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name,
            tagline,
            website,
            description,
            toneOfVoice,
            audience,
            sellingPoints,
            guardrails,
          }),
        });
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(d.error ?? "Save failed");
        toast.success("Brand saved");
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Save failed");
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Brand profile</CardTitle>
        <CardDescription>
          Who you are, how you sound and what you never say — the source of truth for every AI-written word.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="grid gap-1.5">
            <Label htmlFor="brand-name">Name</Label>
            <Input
              id="brand-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Derma Direct"
              autoComplete="off"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="brand-tagline">Tagline</Label>
            <Input
              id="brand-tagline"
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              placeholder="A line that sums you up"
              autoComplete="off"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="brand-website">Website</Label>
            <Input
              id="brand-website"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              placeholder="https://example.co.uk"
              autoComplete="off"
            />
          </div>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="brand-description">About the brand</Label>
          <textarea
            id="brand-description"
            rows={8}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="About the brand — who you are, what you sell, to whom."
            className={textareaCls}
          />
          <p className="text-xs text-muted-foreground">
            The long write-up — who you are, what you sell, to whom. The more specific, the better the drafts.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="brand-tone">Tone of voice</Label>
            <textarea
              id="brand-tone"
              rows={3}
              value={toneOfVoice}
              onChange={(e) => setToneOfVoice(e.target.value)}
              placeholder="How you sound: warm, clinical, playful…"
              className={textareaCls}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="brand-audience">Audience</Label>
            <textarea
              id="brand-audience"
              rows={3}
              value={audience}
              onChange={(e) => setAudience(e.target.value)}
              placeholder="Who you sell to."
              className={textareaCls}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="brand-usps">Selling points</Label>
            <textarea
              id="brand-usps"
              rows={3}
              value={sellingPoints}
              onChange={(e) => setSellingPoints(e.target.value)}
              placeholder="What makes you different — USPs, guarantees, certifications."
              className={textareaCls}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="brand-guardrails">Guardrails</Label>
            <textarea
              id="brand-guardrails"
              rows={3}
              value={guardrails}
              onChange={(e) => setGuardrails(e.target.value)}
              placeholder="Things AI copy must never say — claims, discounts, competitors…"
              className={textareaCls}
            />
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <div>
            <Button onClick={save} disabled={pending}>
              {pending ? <RiLoader4Line className="size-4 animate-spin" /> : <RiSaveLine className="size-4" />} Save
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            This profile is injected into every AI draft (messages, automations, follow-ups).
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
