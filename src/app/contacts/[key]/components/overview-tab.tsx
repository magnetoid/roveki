import { OverviewStats } from "./kpi-health";
import { SpendByQuarter } from "./spend-by-quarter";
import { ProductsDue } from "./products-due";
import { RecentOrders } from "./recent-orders";
import { ClinicCard } from "./clinic-card";
import type { ContactContext } from "@/lib/crm/contact-context";
import type {
  ClinicMate,
  ProfileContact,
  ProfileOrder,
  ProfileProduct,
  ProfileProfitability,
  ProfileSummary,
} from "@/lib/crm/customer-profile";

/**
 * The Overview tab: four numbers, the direction they are moving, what is due,
 * and what was last bought.
 *
 * Deliberately short. Everything that used to sit below this — profitability
 * detail, product intelligence, pricing, website activity, marketing, documents
 * — is a question you ask ON PURPOSE, so it lives behind the tab that names it.
 * The four blocks here are the ones you want without asking.
 */
export function OverviewTab({
  s,
  contact,
  currency,
  profitability,
  ctx,
  products,
  orders,
  clinicMates,
  canOrder,
  storeOn,
  todayMs,
}: {
  s: ProfileSummary;
  contact: ProfileContact | null;
  currency: string;
  profitability: ProfileProfitability | null;
  ctx: ContactContext;
  products: ProfileProduct[];
  orders: ProfileOrder[];
  clinicMates: ClinicMate[];
  canOrder: boolean;
  /** The Online store switch: off hides everything built from orders. */
  storeOn: boolean;
  todayMs: number;
}) {
  // Everything on this tab is built from orders, so with the store off it is
  // empty rather than a page of zeros.
  if (!storeOn) return null;
  return (
    <div className="flex flex-col gap-4">
      <OverviewStats s={s} currency={currency} profitability={profitability} ctx={ctx} />
      <SpendByQuarter quarters={ctx.quarters} currency={currency} />
      <ProductsDue products={products} orderCount={orders.length} todayMs={todayMs} />
      <RecentOrders customerKey={s.customerKey} orders={orders} currency={currency} canOrder={canOrder} />
      <ClinicCard clinicMates={clinicMates} contact={contact} currency={currency} />
    </div>
  );
}
