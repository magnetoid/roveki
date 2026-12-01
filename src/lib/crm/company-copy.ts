import { appLocale } from "@/lib/format";
/**
 * The Company 360 wording — every sentence, caption and basis line on
 * /companies/[name], computed rather than typed at request time.
 *
 * ADR 0016: a narrated number is one the SQL produced and the page reads aloud.
 * ADR 0011: every widget explains itself. Those two rules together are what this
 * module is — the account view puts six figures in one bordered band, and four
 * of them are measured on DIFFERENT bases (orders count every status, spend is
 * paid-only and ex-VAT, the revenue bars are gross inc-VAT, the forecast is a
 * recompute heuristic). Without the captions the band reads as six facts about
 * one thing; with them it reads honestly. The captions are therefore content,
 * not decoration, and content gets a pure module and a test.
 *
 * Pure: no imports, no I/O, no clock, no money formatting. Money and dates
 * arrive PRE-FORMATTED because Intl, the store currency and the project's
 * "show pennies" setting all live outside the copy.
 *
 * The rule the wording encodes, borrowed from contacts-copy.ts: a clause about
 * an empty thing is OMITTED, never zeroed. "0 open complaints" is noise dressed
 * as information.
 */

export interface CompanyCopyInput {
  /** False while the Online store is off: captions stop mentioning orders. Defaults to true. */
  store?: boolean;
  /** Contacts whose billing company matches this account. */
  contacts: number;
  /** Orders across those contacts — EVERY status, cancelled and failed included. */
  orders: number;
  /** The paid (completed/processing) subset, which is what spend is measured on. */
  paidOrders: number;
  /** Open tasks against any member. */
  openTasks: number;
  /** Complaints against any member still in `open`. */
  openComplaints: number;
  /** Average order value, PRE-FORMATTED ("£370"), or null with no paid orders. */
  aov: string | null;
  /** Most recent order date, PRE-FORMATTED ("18 Aug 2026"), or null. */
  lastOrderDate: string | null;
  /** True once a recompute has put a non-zero 12-month forecast on the account. */
  hasForecast: boolean;
  /** Average churn risk 0-100, or null when no member carries a score. */
  churnRisk: number | null;
  /** Members that actually carry a churn score — AVG silently ignores the rest. */
  scoredContacts: number;
  /** Non-terminal deals on the account. */
  openDeals: number;
  /** Their combined value, PRE-FORMATTED ("£4,200"). */
  openDealValue: string;
  /** Deals on the account in total, open or closed. */
  totalDeals: number;
}

export interface CompanyCopy {
  /** Caption under the Contacts cell — how membership of the account is decided. */
  contactsSub: string;
  /** Caption under the Orders cell — why it does not agree with Total spend. */
  ordersSub: string;
  /** Caption under Total spend — the AOV and the basis. */
  spendSub: string;
  /** Caption under Last order. */
  lastOrderSub: string;
  /** Caption under Predicted 12m. */
  predictedSub: string;
  /** Caption under Churn risk — the denominator, and any open complaint. */
  churnSub: string;
  /** Revenue panel: right-hand meta, the basis caption, and the empty state. */
  revenueMeta: string;
  revenueCaption: string;
  /**
   * What to say when a panel has nothing to draw. These are always present, and
   * the component that HOLDS the data decides whether to show them — one
   * emptiness test, at the only place that can see the rows, rather than a
   * second copy of the same condition here that could drift out of step with it.
   */
  revenueEmpty: string;
  brandCaption: string;
  brandEmpty: string;
  dealsCaption: string;
  dealsMeta: string;
  dealsEmpty: string;
  productsCaption: string;
  notesCaption: string;
  activityCaption: string;
  /** The one line under the Members heading: what its columns are measured on. */
  membersBasis: string;
}

const n = (v: number) => v.toLocaleString(appLocale());
const s = (v: number) => (v === 1 ? "" : "s");

/** "2 open tasks", or nothing at all when the queue is empty. */
function tasksClause(openTasks: number): string | null {
  return openTasks > 0 ? `${n(openTasks)} open task${s(openTasks)}` : null;
}

function join(parts: (string | null)[]): string {
  return parts.filter((p): p is string => p != null && p !== "").join(" · ");
}

export function companyCopy(i: CompanyCopyInput): CompanyCopy {
  // Orders counts every status; spend counts only the paid ones. Naming both
  // numbers in the caption is the cheapest way to stop the reader dividing one
  // by the other and getting a wrong AOV.
  const ordersSub =
    i.orders <= 0
      ? join(["no orders on record", tasksClause(i.openTasks)])
      : join([`${n(i.paidOrders)} of ${n(i.orders)} paid`, tasksClause(i.openTasks)]);

  const spendSub =
    i.paidOrders <= 0
      ? "no paid orders yet · ex-VAT, net of refunds"
      : join([i.aov ? `AOV ${i.aov}` : null, "paid orders only, ex-VAT"]);

  const lastOrderSub = i.lastOrderDate ?? "no orders on record";

  // predicted_clv is a recompute heuristic, so a brand-new database reads £0 —
  // which is a missing number, not a forecast of nothing.
  const predictedSub = i.hasForecast
    ? "sum across contacts · ex-VAT forecast"
    : "no forecast yet — run a recompute";

  let churnSub: string;
  if (i.churnRisk == null || i.scoredContacts <= 0) {
    churnSub = "no churn scores yet — run a recompute";
  } else {
    const denominator =
      i.scoredContacts >= i.contacts
        ? `avg of all ${n(i.contacts)} contact${s(i.contacts)}`
        : `avg of ${n(i.scoredContacts)} of ${n(i.contacts)} contacts`;
    const complaints =
      i.openComplaints > 0 ? `${n(i.openComplaints)} open complaint${s(i.openComplaints)}` : null;
    churnSub = join([denominator, complaints]);
  }

  const store = i.store ?? true;
  const contactsSub = store ? "grouped by the company on their order billing" : "grouped by their company";

  const revenueMeta = "12 months · inc VAT";
  const revenueCaption =
    "Gross order value including VAT and shipping, completed and processing orders, across every contact at this company. Total spend above is the ex-VAT paid figure, so the bars will not add up to it.";
  const revenueEmpty = "No completed or processing orders in the last 12 months.";

  const brandCaption =
    "Share of ex-VAT product spend, all time — line items net of refunds, shipping excluded.";
  const brandEmpty = "No purchases yet.";

  const dealsCaption =
    "Deals filed against this account or any of its contacts, newest first. \u201cIn play\u201d counts only stages that are not yet won or lost.";
  const dealsMeta =
    i.openDeals > 0
      ? `${n(i.openDeals)} open · ${i.openDealValue} in play`
      : i.totalDeals > 0
        ? "nothing open"
        : "none yet";
  const dealsEmpty = "No deals on this account.";

  const productsCaption = "Top 10 lines by ex-VAT product spend, all time.";
  const notesCaption = "Notes filed against the account. Private notes stay with their author.";
  const activityCaption = store
    ? "Newest first across orders, shared notes, deals, messages and tasks for every member."
    : "Newest first across shared notes, deals, messages and tasks for every member.";

  const membersBasis = `${n(i.contacts)} contact${s(i.contacts)} · orders count every status; spend is paid-only and ex-VAT, biggest spender first.`;

  return {
    contactsSub,
    ordersSub,
    spendSub,
    lastOrderSub,
    predictedSub,
    churnSub,
    revenueMeta,
    revenueCaption,
    revenueEmpty,
    brandCaption,
    brandEmpty,
    dealsCaption,
    dealsMeta,
    dealsEmpty,
    productsCaption,
    notesCaption,
    activityCaption,
    membersBasis,
  };
}
