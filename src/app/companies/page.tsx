import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { CompanyFilters } from "@/components/companies/company-filters";
import { CompaniesColumnsProvider, CompaniesSettingsButton, CompaniesTable } from "@/components/companies/companies-table";
import { requirePageUser } from "@/lib/session";
import { getUserPreferences } from "@/lib/crm/preferences";
import { listCompanies, companyCount, listCompanyCountries, type CompanyFilter } from "@/lib/crm/companies";
import { storeCurrency } from "@/lib/analytics/queries";
import { PluginDisabled } from "@/components/plugin-disabled";
import { isPluginEnabled, isStoreOn } from "@/lib/plugins";

export const dynamic = "force-dynamic";

export default async function CompaniesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; from?: string; to?: string; country?: string; hasOrders?: string; sort?: string; dir?: string }>;
}) {
  if (!(await isPluginEnabled("companies"))) return <PluginDisabled title="Companies" name="Companies" />;
  const me = await requirePageUser(); // deactivated users keep a valid cookie — don't render company PII
  const sp = await searchParams;
  const q = sp.q?.trim() || undefined;
  // With no online store the order-based sorts and filters mean nothing: they
  // are ignored (not rewritten) and the list falls back to contacts, then name.
  const storeOn = await isStoreOn();
  const sortParam = storeOn ? sp.sort : sp.sort === "name" ? "name" : "contacts";
  // Name sorts read most naturally A→Z; the value sorts default to highest-first.
  const dir: "asc" | "desc" = sp.dir === "asc" ? "asc" : sp.dir === "desc" ? "desc" : sortParam === "name" ? "asc" : "desc";
  const filter: CompanyFilter = {
    q,
    from: storeOn ? sp.from?.trim() || undefined : undefined,
    to: storeOn ? sp.to?.trim() || undefined : undefined,
    country: sp.country?.trim() || undefined,
    hasOrders: storeOn ? sp.hasOrders : undefined,
    sort: sortParam,
    dir,
  };
  const [companies, total, currency, countries, prefs] = await Promise.all([
    listCompanies(filter),
    companyCount(filter),
    storeCurrency(),
    listCompanyCountries(),
    getUserPreferences(me.id),
  ]);

  return (
    <CompaniesColumnsProvider initialColumns={prefs.companyColumns}>
    <div>
      <PageHeader
        title="Companies"
        description={`Companies and clinics collected automatically from imported order billing — grouped from every customer’s company. Open one to see all its contacts${storeOn ? " and combined spend" : ""}.`}
      >
        <CompaniesSettingsButton />
      </PageHeader>
      <CompanyFilters countries={countries} />

      <div className="mb-4 text-sm text-muted-foreground">
        {q ? (
          <>
            {companies.length} match{companies.length === 1 ? "" : "es"} for “{q}” ·{" "}
            <Link href="/companies" className="text-primary hover:underline">clear</Link>
          </>
        ) : (
          <>{total} compan{total === 1 ? "y" : "ies"} across your customer base</>
        )}
      </div>

      {companies.length === 0 ? (
        <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
          {q ? (
            "No companies match that search."
          ) : (
            <>
              No companies yet. Companies are collected automatically from imported order billing (the clinic /
              business name on each order). Import or sync your store from <strong>Settings → Data</strong>, then
              they’ll appear here.
            </>
          )}
        </div>
      ) : (
        <CompaniesTable rows={companies} currency={currency} />
      )}
    </div>
    </CompaniesColumnsProvider>
  );
}
