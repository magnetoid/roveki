import { RiMailLine } from "@/lib/icons/remix-shim";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatNumber, formatPercent, formatCurrency, formatRelative, formatDate } from "@/lib/format";
import type { CampaignView, CampaignAggregates } from "@/lib/omnisend/campaign-stats";

export function CampaignsPanel({
  campaigns,
  totals,
  syncedAt,
  currency,
}: {
  campaigns: CampaignView[];
  totals: CampaignAggregates;
  syncedAt: Date | string | null;
  currency: string;
}) {
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <RiMailLine className="size-4" /> Recent Omnisend campaigns
        </CardTitle>
        <CardDescription>
          Account-level send / open / click aggregates from Omnisend (read-only). Per-contact
          engagement is not exposed by the Omnisend API.
          {syncedAt ? <> Synced {formatRelative(syncedAt)}.</> : null}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {campaigns.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No campaigns synced yet — they refresh on the next scheduled sync once an Omnisend API
            key is set.
          </p>
        ) : (
          <>
            <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Sent" value={formatNumber(totals.sent)} />
              <Stat label="Open rate" value={formatPercent(totals.openRate, 1)} />
              <Stat label="Click rate" value={formatPercent(totals.clickRate, 1)} />
              <Stat label="Revenue" value={formatCurrency(totals.revenue, currency)} />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-13">
                <thead>
                  <tr className="border-b bg-muted/40 text-left text-11 font-semibold uppercase tracking-[0.07em] text-muted-foreground">
                    <th className="py-2 pr-3">Campaign</th>
                    <th className="py-2 pr-3">Sent</th>
                    <th className="py-2 pr-3">Sent #</th>
                    <th className="py-2 pr-3">Open</th>
                    <th className="py-2 pr-3">Click</th>
                    <th className="py-2">Revenue</th>
                  </tr>
                </thead>
                <tbody>
                  {campaigns.map((c) => (
                    <tr key={c.id} className="border-b last:border-0">
                      <td className="py-2 pr-3">
                        <span className="font-medium">{c.name ?? c.id}</span>
                        {c.status ? (
                          <span className="ml-2 text-xs text-muted-foreground">{c.status}</span>
                        ) : null}
                      </td>
                      <td className="py-2 pr-3 text-muted-foreground">{formatDate(c.sendDate)}</td>
                      <td className="py-2 pr-3">{formatNumber(c.sent)}</td>
                      <td className="py-2 pr-3">{formatPercent(c.openRate, 1)}</td>
                      <td className="py-2 pr-3">{formatPercent(c.clickRate, 1)}</td>
                      <td className="py-2">{formatCurrency(c.revenue, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-19 leading-none font-semibold tracking-[-0.02em] tabular-nums">{value}</div>
    </div>
  );
}
