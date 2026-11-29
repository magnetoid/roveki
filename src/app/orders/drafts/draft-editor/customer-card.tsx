"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ADDRESS_FIELDS } from "./types";

/**
 * WHO the order is for, first — the order the work actually happens in:
 * identify the customer, capture where it is going, then what is in it, then
 * how it ships. The address used to live inside Delivery, three cards down,
 * which meant the person you were quoting was described at the bottom of the
 * page and their address further down still.
 */
export function CustomerCard({
  customerKey,
  setCustomerKey,
  couponCode,
  setCouponCode,
  prefilled,
  addr,
  setAddrField,
}: {
  customerKey: string;
  setCustomerKey: (v: string) => void;
  couponCode: string;
  setCouponCode: (v: string) => void;
  /** What the account lookup filled in, or null. */
  prefilled: string | null;
  addr: Record<string, string>;
  setAddrField: (key: string, value: string) => void;
}) {
  return (
<Card>
  <CardHeader>
    <CardTitle className="text-base">Customer</CardTitle>
  </CardHeader>
  <CardContent className="space-y-3 text-sm">
    <div className="flex flex-wrap gap-3">
      <div className="min-w-64 flex-1">
        <label className="mb-1 block text-xs text-muted-foreground">Customer email</label>
        <Input
          type="email"
          placeholder="customer@example.com"
          value={customerKey}
          onChange={(e) => setCustomerKey(e.target.value)}
        />
      </div>
      <div className="min-w-48">
        <label className="mb-1 block text-xs text-muted-foreground">Coupon code (applied at checkout)</label>
        <Input placeholder="e.g. WELCOME10" value={couponCode} onChange={(e) => setCouponCode(e.target.value)} />
      </div>
    </div>

    <div className="border-t pt-3">
      <div className="text-xs font-medium">Name &amp; delivery address (optional)</div>
      <p className="mt-0.5 text-xs text-muted-foreground">
        Carried onto the order, so it&apos;s complete in your store and tax is worked out against the customer
        rather than your shop&apos;s own address.
      </p>
      {prefilled ? <p className="mt-1 text-xs text-emerald-600">{prefilled}</p> : null}
      <div className="mt-2 flex flex-wrap gap-2">
        {ADDRESS_FIELDS.map((f) => (
          <label key={f.key} className="flex flex-col gap-1 text-xs text-muted-foreground">
            {f.label}
            <Input
              className={f.w}
              value={addr[f.key] ?? ""}
              onChange={(e) => setAddrField(f.key, e.target.value)}
            />
          </label>
        ))}
      </div>
    </div>
  </CardContent>
</Card>
  );
}
