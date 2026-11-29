"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ActivityIcon, LoaderCircleIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

type ServiceResult = { ok: boolean; error?: string };
type TestResult = {
  ok: boolean;
  google?: ServiceResult;
  hunter?: ServiceResult | null;
  companiesHouse?: ServiceResult | null;
  error?: string;
};

/** "Google Places ✓ · Hunter ✗ HTTP 401 · Companies House —" style summary. */
function serviceLine(label: string, r: ServiceResult | null | undefined) {
  if (!r) return `${label} —`;
  return r.ok ? `${label} ✓` : `${label} ✗ ${r.error ?? "failed"}`;
}

export function LeadFinderPluginForm({
  googleMask,
  hunterMask,
  companiesHouseMask,
}: {
  googleMask: string | null;
  hunterMask: string | null;
  companiesHouseMask: string | null;
}) {
  const router = useRouter();
  const [googleKey, setGoogleKey] = useState("");
  const [hunterKey, setHunterKey] = useState("");
  const [companiesHouseKey, setCompaniesHouseKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<TestResult | null>(null);

  async function save() {
    // All three are secrets — only send non-empty values so blanks don't wipe saved keys.
    const body: Record<string, string> = {};
    if (googleKey.trim()) body.googleMapsApiKey = googleKey.trim();
    if (hunterKey.trim()) body.hunterApiKey = hunterKey.trim();
    if (companiesHouseKey.trim()) body.companiesHouseApiKey = companiesHouseKey.trim();
    setSaving(true);
    try {
      const res = await fetch("/api/settings/credentials", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error ?? "Save failed");
      }
      toast.success("Lead Finder settings saved");
      setGoogleKey("");
      setHunterKey("");
      setCompaniesHouseKey("");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function runTest() {
    setTesting(true);
    setTest(null);
    try {
      const res = await fetch("/api/admin/plugins/leadfinder/test", { method: "POST" });
      const d: TestResult = await res.json();
      setTest(d);
      const summary = [
        serviceLine("Google Places", d.google),
        serviceLine("Hunter", d.hunter),
        serviceLine("Companies House", d.companiesHouse),
      ].join(" · ");
      if (d.ok) toast.success(summary);
      else toast.error(d.error ?? summary);
    } catch {
      toast.error("Test failed");
    } finally {
      setTesting(false);
    }
  }

  const inputCls =
    "w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <div className="space-y-4">
      <div>
        <label className="text-xs font-medium text-muted-foreground">Google Maps API key</label>
        <input
          type="password"
          autoComplete="off"
          value={googleKey}
          onChange={(e) => setGoogleKey(e.target.value)}
          placeholder={googleMask ? `Saved: ${googleMask} — enter a new key to replace` : "AIza…"}
          className={inputCls + " mt-1"}
        />
        <p className="mt-1 text-xs text-muted-foreground">
          Required for search. Google Cloud Console → enable “Places API (New)” → create an API key restricted to
          it. Searches bill per request.
        </p>
      </div>
      <div>
        <label className="text-xs font-medium text-muted-foreground">Hunter.io API key</label>
        <input
          type="password"
          autoComplete="off"
          value={hunterKey}
          onChange={(e) => setHunterKey(e.target.value)}
          placeholder={hunterMask ? `Saved: ${hunterMask} — enter a new key to replace` : "Optional"}
          className={inputCls + " mt-1"}
        />
        <p className="mt-1 text-xs text-muted-foreground">
          Optional — adds known business emails per domain. hunter.io → API.
        </p>
      </div>
      <div>
        <label className="text-xs font-medium text-muted-foreground">Companies House API key</label>
        <input
          type="password"
          autoComplete="off"
          value={companiesHouseKey}
          onChange={(e) => setCompaniesHouseKey(e.target.value)}
          placeholder={companiesHouseMask ? `Saved: ${companiesHouseMask} — enter a new key to replace` : "Optional"}
          className={inputCls + " mt-1"}
        />
        <p className="mt-1 text-xs text-muted-foreground">
          Optional, free — UK company registry enrichment. developer.company-information.service.gov.uk.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={save} disabled={saving}>
          {saving ? <LoaderCircleIcon className="size-4 animate-spin" /> : null}
          Save settings
        </Button>
        <Button size="sm" variant="outline" onClick={runTest} disabled={testing}>
          {testing ? <LoaderCircleIcon className="size-4 animate-spin" /> : <ActivityIcon className="size-4" />}
          Test connection
        </Button>
        {test ? (
          <span className={"text-sm " + (test.ok ? "text-emerald-600" : "text-red-600")}>
            {test.error && !test.google
              ? `✗ ${test.error}`
              : [
                  serviceLine("Google Places", test.google),
                  serviceLine("Hunter", test.hunter),
                  serviceLine("Companies House", test.companiesHouse),
                ].join(" · ")}
          </span>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        Secrets are stored in the database (same trust level as your other credentials) and never sent to the
        browser.
      </p>
    </div>
  );
}
