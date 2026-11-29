import Link from "next/link";
import { RiArrowLeftLine, RiErrorWarningLine } from "@/lib/icons/remix-shim";
import { PageHeader } from "@/components/page-header";
import { AccessDenied } from "@/components/access-denied";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { MergePairCard } from "@/components/customers/merge-pair-card";
import { CompanyDedupPanel } from "@/components/customers/company-dedup-panel";
import { MergedCustomersPanel } from "@/components/customers/merged-customers-panel";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { findDuplicateCandidates, listMerges } from "@/lib/crm/merge";
import { findCompanyDuplicateGroups, findUserDuplicateGroups } from "@/lib/crm/dedup";
import { storeCurrency } from "@/lib/analytics/queries";
import { PluginDisabled } from "@/components/plugin-disabled";
import { isPluginEnabled } from "@/lib/plugins";

export const dynamic = "force-dynamic";

/** The system-wide dedup surface: duplicate contacts (mergeable), duplicate
 * company spellings (normalizable) and look-alike staff accounts (admin info). */
export default async function DuplicatesPage() {
  if (!(await isPluginEnabled("dedup"))) return <PluginDisabled title="Duplicates" name="Deduplication" />;
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "manager")) return <AccessDenied title="Duplicates" min="manager" />;
  const isAdmin = me.role === "admin";

  // Company spellings are merged through /api/companies, which belongs to the
  // Companies plugin — off, the section has nothing it could act with.
  const companiesOn = await isPluginEnabled("companies");
  const [pairs, companyGroups, userGroups, currency, merges] = await Promise.all([
    findDuplicateCandidates(),
    companiesOn ? findCompanyDuplicateGroups() : Promise.resolve([]),
    isAdmin ? findUserDuplicateGroups() : Promise.resolve([]),
    storeCurrency(),
    listMerges(),
  ]);

  return (
    <div className="space-y-8">
      <PageHeader
        title="Deduplication"
        description="One place to clean the account base: merge duplicate contacts, normalize company spellings, and review look-alike staff accounts. Merges and renames persist — future store syncs keep folding the duplicates into the record you kept, and every merge stays visible below."
      >
        <Button variant="outline" size="sm" render={<Link href="/contacts" />}>
          <RiArrowLeftLine /> Back to customers
        </Button>
      </PageHeader>

      {/* Contacts */}
      <section>
        <h2 className="mb-2 text-base font-medium">
          Contacts {pairs.length > 0 ? <Badge variant="secondary">{pairs.length}</Badge> : null}
        </h2>
        {pairs.length === 0 ? (
          <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
            No duplicate candidates found. Contacts are compared by phone number, company + last name, and first + last name.
          </p>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {pairs.length} candidate pair{pairs.length === 1 ? "" : "s"}
              {pairs.length >= 50 ? " (showing the first 50)" : ""}. Merging moves all history to the surviving contact.
            </p>
            {pairs.map((p) => (
              <MergePairCard key={`${p.a.key}|${p.b.key}`} pair={p} currency={currency} />
            ))}
          </div>
        )}
      </section>

      {/* Companies */}
      {companiesOn ? (
        <section>
          <h2 className="mb-2 text-base font-medium">
            Companies {companyGroups.length > 0 ? <Badge variant="secondary">{companyGroups.length}</Badge> : null}
          </h2>
          <p className="mb-3 text-sm text-muted-foreground">
            Companies are derived from each contact&apos;s company field, so &quot;Acme Ltd&quot; and &quot;ACME Limited&quot; split one
            account in two. Merging rewrites the contacts onto one canonical spelling — and remembers it, so order billing
            re-importing the old spelling gets normalized on every sync.
          </p>
          <CompanyDedupPanel groups={companyGroups} currency={currency} />
        </section>
      ) : null}

      {/* Merged customers — the persistent register */}
      <section>
        <h2 className="mb-2 text-base font-medium">
          Merged customers {merges.length > 0 ? <Badge variant="secondary">{merges.length}</Badge> : null}
        </h2>
        <p className="mb-3 text-sm text-muted-foreground">
          Every merge is recorded permanently: orders, messages and billing arriving under a merged identity keep folding
          into the surviving contact automatically. Unmerging separates their store data again (records moved during the
          merge stay with the survivor).
        </p>
        <MergedCustomersPanel
          merges={merges.map((m) => ({
            oldKey: m.oldKey,
            newKey: m.newKey,
            winnerName: m.winnerName,
            mergedAt: m.mergedAt ? m.mergedAt.toISOString() : null,
            mergedByName: m.mergedByName,
          }))}
        />
      </section>

      {/* Staff users (admin only) */}
      {isAdmin ? (
        <section>
          <h2 className="mb-2 text-base font-medium">
            Staff accounts {userGroups.length > 0 ? <Badge variant="secondary">{userGroups.length}</Badge> : null}
          </h2>
          {userGroups.length === 0 ? (
            <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
              No look-alike staff accounts — users are compared by full name and email prefix.
            </p>
          ) : (
            <div className="space-y-3">
              {userGroups.map((g, i) => (
                <div key={i} className="rounded-xl border bg-card p-4">
                  <div className="mb-2 flex items-center gap-2 text-sm">
                    <RiErrorWarningLine className="size-4 text-amber-500" />
                    <span className="font-medium">{g.users.length} accounts</span>
                    <span className="text-muted-foreground">· {g.reason}</span>
                  </div>
                  <ul className="space-y-1 text-sm">
                    {g.users.map((u) => (
                      <li key={u.id} className="flex items-center gap-2">
                        <span className="font-medium">{u.name || "—"}</span>
                        <span className="text-muted-foreground">{u.email}</span>
                        <Badge variant="outline" className="capitalize">{u.role}</Badge>
                        {!u.active ? <Badge variant="secondary">inactive</Badge> : null}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-xs text-muted-foreground">
                    If these are the same person, deactivate the spare on{" "}
                    <Link href="/settings/users" className="text-primary hover:underline">
                      Users &amp; roles
                    </Link>
                    .
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
