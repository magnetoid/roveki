import Link from "next/link";
import { listLapsed } from "@/lib/growth/winback";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { AccessDenied } from "@/components/access-denied";
import { storeCurrency } from "@/lib/analytics/queries";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { RiUserFollowLine } from "@/lib/icons/remix-shim";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatCurrency, formatDate, formatNumber } from "@/lib/format";
import { WinbackDraft } from "@/components/customers/winback-draft";
import { PluginDisabled } from "@/components/plugin-disabled";
import { isPluginEnabled } from "@/lib/plugins";

export const dynamic = "force-dynamic";

export default async function WinbackPage() {
  if (!(await isPluginEnabled("winback"))) return <PluginDisabled title="Win-back" name="Win-back" />;
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "sales")) return <AccessDenied title="Win-back" min="sales" />;
  const [{ rows, total }, currency] = await Promise.all([listLapsed(60), storeCurrency()]);

  return (
    <div>
      <PageHeader
        title="Win-back"
        description={
          total > rows.length
            ? `The ${rows.length} lapsed accounts most likely to reactivate, out of ${formatNumber(total)} eligible — generate a personalized AI win-back email in one click, then edit and send.`
            : "Re-engage lapsed accounts, ranked by reactivation likelihood — generate a personalized AI win-back email in one click, then edit and send."
        }
      />

      {rows.length === 0 ? (
        <EmptyState
          icon={RiUserFollowLine}
          title="No lapsed customers right now — nice."
          description="Accounts that stop reordering will appear here, ranked by how likely they are to come back."
        />
      ) : (
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Customer</TableHead>
                <TableHead>Stage</TableHead>
                <TableHead className="text-right">Reactivation</TableHead>
                <TableHead className="text-right">Lifetime spend</TableHead>
                <TableHead>Last order</TableHead>
                <TableHead className="text-right">Win-back</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.customerKey}>
                  <TableCell>
                    <Link href={`/contacts/${encodeURIComponent(r.customerKey)}`} className="font-medium hover:underline">
                      {r.name}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant="outline"
                      className={
                        r.lifecycleStage === "Churned"
                          ? "border-rose-400 text-rose-600 dark:text-rose-400"
                          : "border-amber-400 text-amber-600 dark:text-amber-400"
                      }
                    >
                      {r.lifecycleStage}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <span
                      className={`tabular-nums font-medium ${
                        r.reactivationScore >= 60
                          ? "text-emerald-600 dark:text-emerald-400"
                          : r.reactivationScore >= 35
                            ? "text-amber-600 dark:text-amber-400"
                            : "text-muted-foreground"
                      }`}
                      title="Estimated win-back likelihood (0–100)"
                    >
                      {r.reactivationScore}
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatCurrency(r.totalSpent, currency)}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {r.lastOrderAt ? formatDate(r.lastOrderAt) : "—"}
                    {r.recencyDays != null ? ` · ${r.recencyDays}d ago` : ""}
                  </TableCell>
                  <TableCell className="text-right">
                    <WinbackDraft customerKey={r.customerKey} name={r.name} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
