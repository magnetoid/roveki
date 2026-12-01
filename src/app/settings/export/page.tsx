import { DownloadIcon } from "lucide-react";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { listSegments } from "@/lib/segments/service";
import { isStoreOn } from "@/lib/plugins";
import { AccessDenied } from "@/components/access-denied";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { SegmentExport } from "@/components/settings/segment-export";

export const dynamic = "force-dynamic";

function DownloadCard({ title, desc, href }: { title: string; desc: string; href: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
        <CardDescription>{desc}</CardDescription>
      </CardHeader>
      <CardContent>
        <Button variant="outline" size="sm" render={<a href={href} />}>
          <DownloadIcon /> Download CSV
        </Button>
      </CardContent>
    </Card>
  );
}

/** The single home for every bulk export in the app (§data). Per-record exports
 * (a single contact's GDPR file) stay on that record; this is the bulk hub. */
export default async function ExportPage() {
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "manager")) return <AccessDenied title="Export" min="manager" />;
  const [segments, storeOn] = await Promise.all([listSegments(), isStoreOn()]);

  return (
    <div>
      <PageHeader
        title="Export"
        description="Download your data as CSV. All exports are PII — they're limited to managers and admins and recorded in the audit log."
      />
      <div className="grid max-w-2xl gap-4">
        <DownloadCard
          title="Contacts"
          desc={
            storeOn
              ? "Every contact with lifecycle, RFM, spend (ex-VAT), reorder timing and contact details."
              : "Every contact with their company and contact details."
          }
          href="/api/customers/export"
        />
        {storeOn ? (
          <>
            <DownloadCard
              title="Reorder cadence"
              desc="Contacts with their median interpurchase interval and predicted next-order date — for cadence planning."
              href="/api/customers/cadence-export"
            />
            <DownloadCard
              title="Products"
              desc="Products with sales, buyers, replenishment cycle and (where set) cost and margin."
              href="/api/products/export"
            />
          </>
        ) : null}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Segment members</CardTitle>
            <CardDescription>Export the members of any saved segment.</CardDescription>
          </CardHeader>
          <CardContent>
            <SegmentExport segments={segments.map((s) => ({ id: s.id, name: s.name }))} />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
