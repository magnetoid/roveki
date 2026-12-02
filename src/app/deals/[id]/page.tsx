import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeftIcon } from "lucide-react";
import { SetBreadcrumb } from "@/components/set-breadcrumb";
import { QuickNoteButton } from "@/components/notes/quick-note-button";
import { AccessDenied } from "@/components/access-denied";
import { PluginDisabled } from "@/components/plugin-disabled";
import { DealDetail } from "@/components/deals/deal-detail";
import { StageStepper } from "@/components/deals/stage-stepper";
import { DealCustomerSnapshot } from "@/components/deals/deal-customer-snapshot";
import { DeleteDealButton } from "@/components/deals/delete-deal-button";
import { requirePageUser } from "@/lib/session";
import { atLeastRole } from "@/lib/roles";
import { isPluginEnabled, isStoreOn } from "@/lib/plugins";
import { getDealById } from "@/lib/crm/deals";
import { getConversationContext } from "@/lib/messaging/inbox";
import { listInvoicesForDeal } from "@/lib/billing/invoices";
import { listPaymentLinksForDeal } from "@/lib/billing/payment-links";
import { listUsers } from "@/lib/auth/users";
import { listCompanies } from "@/lib/crm/companies";
import { isStripeConfigured } from "@/lib/stripe/client";
import { isSuperConfigured } from "@/lib/settings";
import { storeCurrency } from "@/lib/analytics/queries";
import { formatCurrency } from "@/lib/format";
import { dealStageLabel } from "@/lib/crm/constants";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

/** Per-stage accent dot — kept in sync with src/app/deals/page.tsx. */
const STAGE_DOT: Record<string, string> = {
  lead: "bg-slate-400",
  contacted: "bg-sky-400",
  sample_sent: "bg-cyan-400",
  interested: "bg-teal-400",
  quote_sent: "bg-amber-400",
  awaiting: "bg-orange-400",
  first_order: "bg-lime-500",
  converted: "bg-emerald-500",
  lost: "bg-rose-400",
};

export default async function DealDetailPage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await isPluginEnabled("deals"))) return <PluginDisabled title="Deal" name="Deals & pipeline" />;
  const me = await requirePageUser();
  if (!atLeastRole(me.role, "sales")) return <AccessDenied title="Deal" min="sales" />;

  const id = Number((await params).id);
  const deal = Number.isInteger(id) ? await getDealById(id) : null;
  if (!deal) notFound();

  const [invoices, paymentLinks, currency, users, companies, stripePluginOn, stripeConfigured, superPluginOn, superConfigured, companiesPluginOn] =
    await Promise.all([
      listInvoicesForDeal(deal.id),
      listPaymentLinksForDeal(deal.id),
      storeCurrency(),
      listUsers(),
      listCompanies({ limit: 200 }),
      isPluginEnabled("stripe"),
      isStripeConfigured(),
      isPluginEnabled("superpayments"),
      isSuperConfigured(),
      isPluginEnabled("companies"),
    ]);

  const superEnabled = superPluginOn && superConfigured;
  const owners = users.map((u) => ({ id: u.id, name: u.name, email: u.email }));
  const companyNames = companies.map((c) => c.name).filter(Boolean);
  const customerCtx = deal.customerKey ? await getConversationContext(deal.customerKey) : null;

  return (
    <div>
      <SetBreadcrumb label={deal.title} />
      <div className="mb-3">
        <Link
          href="/deals"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground hover:underline"
        >
          <ArrowLeftIcon className="size-4" /> Back to deals
        </Link>
      </div>

      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-2 font-heading text-3xl font-semibold tracking-tight text-heading">
            {deal.title}
            <span className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium">
              <span className={cn("size-1.5 rounded-full", STAGE_DOT[deal.stage] ?? "bg-muted-foreground")} />
              {dealStageLabel(deal.stage)}
            </span>
          </h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {deal.value ? `${formatCurrency(deal.value, currency)} · ex-VAT` : "No deal value set"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <QuickNoteButton entity={{ type: "deal", id: String(deal.id), label: deal.title }} />
          <DeleteDealButton dealId={deal.id} />
        </div>
      </div>

      <StageStepper dealId={deal.id} stage={deal.stage} value={deal.value} currency={currency} />

      {customerCtx ? <DealCustomerSnapshot ctx={customerCtx} currency={currency} store={await isStoreOn()} /> : null}

      <DealDetail
        deal={deal}
        invoices={invoices}
        paymentLinks={paymentLinks}
        currency={currency}
        users={owners}
        companyNames={companyNames}
        stripeEnabled={stripePluginOn}
        stripeConfigured={stripeConfigured}
        superEnabled={superEnabled}
        companiesEnabled={companiesPluginOn}
      />
    </div>
  );
}
