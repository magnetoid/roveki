"use client";

import { useState } from "react";
import { toast } from "sonner";
import { RiSaveLine, RiLoader4Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const OPERATOR_PHONE_KEY = "roveki-operator-phone";

/** Your own phone for click-to-call ("your phone rings first"). Saved per-user
 * server-side so it follows you across devices; also mirrored into localStorage
 * so the New-call dialog on this device seeds instantly. */
export function CallingNumber({ initialPhone }: { initialPhone: string }) {
  const [phone, setPhone] = useState(initialPhone);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      const res = await fetch("/api/settings/preferences", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ operatorPhone: phone.trim() }),
      });
      if (!res.ok) throw new Error("Save failed");
      try {
        window.localStorage.setItem(OPERATOR_PHONE_KEY, phone.trim());
      } catch {
        /* localStorage unavailable — non-fatal */
      }
      toast.success("Calling number saved");
    } catch {
      toast.error("Could not save your calling number");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        type="tel"
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        placeholder="+44 7700 900456"
        className="w-56"
      />
      <Button onClick={save} disabled={saving}>
        {saving ? <RiLoader4Line className="size-4 animate-spin" /> : <RiSaveLine className="size-4" />} Save
      </Button>
    </div>
  );
}
