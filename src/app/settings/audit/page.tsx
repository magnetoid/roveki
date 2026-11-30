import Link from "next/link";
import { requirePageUser } from "@/lib/session";
import { listAudit, auditActions } from "@/lib/crm/audit-log";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { formatRelative } from "@/lib/format";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

function target(entity: string | null, entityId: string | null) {
  if (!entity) return null;
  if (entity === "customer" && entityId && entityId.includes("@")) {
    return (
      <Link href={`/contacts/${encodeURIComponent(entityId)}`} className="hover:underline">
        {entityId}
      </Link>
    );
  }
  return <span>{entity}{entityId ? ` #${entityId}` : ""}</span>;
}

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requirePageUser();
  if (me.role !== "admin") {
    return (
      <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
        You need an admin role to view the audit log.
      </div>
    );
  }

  const sp = await searchParams;
  const page = Math.max(1, Number(typeof sp.page === "string" ? sp.page : "1") || 1);
  const action = typeof sp.action === "string" ? sp.action : undefined;

  const [{ rows, total }, actions] = await Promise.all([
    listAudit({ limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }, action),
    auditActions(),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const hrefFor = (p: number) => {
    const q = new URLSearchParams();
    if (action) q.set("action", action);
    q.set("page", String(p));
    return `/settings/audit?${q.toString()}`;
  };

  return (
    <div>
      <PageHeader title="Audit log" description={`Who did what, when. ${total} entries.`} />

      <div className="mb-4 flex flex-wrap gap-2">
        <Link href="/settings/audit">
          <Badge variant={action ? "outline" : "default"}>All</Badge>
        </Link>
        {actions.map((a) => (
          <Link key={a} href={`/settings/audit?action=${encodeURIComponent(a)}`}>
            <Badge variant={action === a ? "default" : "outline"}>{a}</Badge>
          </Link>
        ))}
      </div>

      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>User</TableHead>
              <TableHead className="hidden sm:table-cell">Action</TableHead>
              <TableHead>Target</TableHead>
              <TableHead>Details</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="h-20 text-center text-muted-foreground">
                  No audit entries.
                </TableCell>
              </TableRow>
            ) : (
              rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap text-muted-foreground">
                    {formatRelative(r.createdAt)}
                  </TableCell>
                  <TableCell>{r.userName || r.userEmail || (r.userId ? `#${r.userId}` : "system")}</TableCell>
                  <TableCell className="hidden font-mono text-xs sm:table-cell">{r.action}</TableCell>
                  <TableCell>{target(r.entity, r.entityId)}</TableCell>
                  <TableCell className="max-w-[20rem] truncate font-mono text-xs text-muted-foreground">
                    {r.detail ? JSON.stringify(r.detail) : ""}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <div className="mt-4 flex items-center justify-between text-sm text-muted-foreground">
        <span>Page {page} of {pages}</span>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} render={<Link href={hrefFor(page - 1)} />}>
            Previous
          </Button>
          <Button variant="outline" size="sm" disabled={page >= pages} render={<Link href={hrefFor(page + 1)} />}>
            Next
          </Button>
        </div>
      </div>
    </div>
  );
}
