import { appLocale } from "@/lib/format";
/**
 * The Orders answer — the sentence at the top of /orders.
 *
 * Deterministic by design, like `briefing-copy.ts` and `contacts-copy.ts`: ADR
 * 0016 says a narrated number is one the SQL computed and the page only reads
 * aloud. No AI call, no request-time wording — the order book must describe
 * itself identically whether or not an API key is configured.
 *
 * Two rules the wording encodes:
 *
 *  1. A queue that is empty is a VERDICT, not a zero. "0 failed payments" is
 *     noise dressed as information; "Nothing needs attention." is the answer.
 *
 *  2. Every figure states its own scope (ADR 0011). The money is a sum over the
 *     PAID statuses only, so it is labelled "paid" and the basis line names
 *     which statuses those are — an unlabelled total across cancelled, failed
 *     and refunded orders would be the biggest number on the screen and mean
 *     something nobody could name.
 *
 * A filtered view answers a different question — "what is in this slice" rather
 * than "what needs attention across the book" — so the attention clause and the
 * money drop out of it entirely rather than being silently re-scoped.
 *
 * Pure module: no imports, no I/O, and no money formatting (the caller formats
 * in the store's currency, which needs Intl and the app's "show pennies"
 * setting — neither belongs in the copy).
 */

export interface OrdersAnswerInput {
  /** Orders the table is listing. Honours every filter, the status chip included. */
  shown: number;
  /**
   * Orders in scope IGNORING the status chip — the set the chip row counts, and
   * the set the attention figures and the money below are drawn from.
   */
  inScope: number;
  /** Human names of the active filters, in reading order. Empty = unfiltered. */
  activeFilters: string[];
  /** Revenue across the paid statuses in scope, PRE-FORMATTED ("£184,610"). */
  paidMoney: string | null;
  /** The statuses that money counts, spoken ("completed", "processing"). */
  paidStatusLabels: string[];
  /** Orders whose payment failed, in scope. */
  failed: number;
  /** Orders on hold, in scope. */
  onHold: number;
  /** Orders refunded, in scope. */
  refunded: number;
}

export interface OrdersAnswer {
  /** The bold opening clause — the size of what you are looking at. */
  leadStrong: string;
  /** The rest of the sentence: what in it needs attention, or what filtered it. */
  leadRest: string;
  /** The standing qualification — what the money counts, and the read-only charter. */
  basis: string;
  /** True when the page should offer a "clear filters" link after the sentence. */
  clearable: boolean;
  /** True when there is nothing to list because nothing has been synced yet. */
  empty: boolean;
}

const n = (v: number) => v.toLocaleString(appLocale());

const orders = (v: number) => `${n(v)} order${v === 1 ? "" : "s"}`;

/** "a, b and c" — an Oxford-less list, which is how the rest of the app reads. */
function list(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * The read-only charter, stated on the screen rather than left to be discovered.
 * It is policy, not data, so it is a constant here rather than a query.
 */
const CHARTER = "Orders are managed in the store; this view is read-only.";

/** "12 need attention — 4 failed payments, 6 on hold and 2 refunded". */
function attentionClause(failed: number, onHold: number, refunded: number): string | null {
  const parts: string[] = [];
  if (failed > 0) parts.push(`${n(failed)} failed payment${failed === 1 ? "" : "s"}`);
  if (onHold > 0) parts.push(`${n(onHold)} on hold`);
  if (refunded > 0) parts.push(`${n(refunded)} refunded`);
  if (parts.length === 0) return null;
  const total = failed + onHold + refunded;
  // One kind of trouble needs no breakdown: "4 need attention — 4 failed
  // payments" is arithmetic, not English.
  if (parts.length === 1) return `${parts[0]} need${total === 1 ? "s" : ""} attention`;
  return `${n(total)} need attention — ${list(parts)}`;
}

export function ordersAnswer(i: OrdersAnswerInput): OrdersAnswer {
  // Nothing synced yet. The page is not "0 orders" — it is unstarted, and the
  // sentence should say what to do rather than report an empty count.
  if (i.shown <= 0 && i.inScope <= 0 && i.activeFilters.length === 0) {
    // The instruction ("run a sync from Settings → Data") belongs to the empty
    // table below, where the missing rows are. Saying it twice on one screen
    // reads as a stutter, so the sentence states the fact and stops.
    return {
      leadStrong: "No orders yet.",
      leadRest: "Nothing has been imported from your WooCommerce store.",
      basis: CHARTER,
      clearable: false,
      empty: true,
    };
  }

  if (i.activeFilters.length > 0) {
    return {
      leadStrong: i.shown === 0 ? "No orders match." : `${orders(i.shown)}.`,
      leadRest:
        i.shown === 0
          ? `Nothing matches ${list(i.activeFilters)} — widen the filters, or clear them to see every order.`
          : `Filtered by ${list(i.activeFilters)}.`,
      basis: CHARTER,
      clearable: true,
      empty: false,
    };
  }

  const attention = attentionClause(i.failed, i.onHold, i.refunded);
  const paid = i.paidStatusLabels.map((s) => s.toLowerCase()).filter(Boolean);

  return {
    leadStrong: i.paidMoney ? `${orders(i.shown)} · ${i.paidMoney} paid.` : `${orders(i.shown)}.`,
    leadRest: attention ? `${attention}.` : "Nothing needs attention.",
    // The money only gets its explanation when there is money on the screen.
    basis: i.paidMoney && paid.length > 0 ? `“Paid” counts ${list(paid)} orders only. ${CHARTER}` : CHARTER,
    clearable: false,
    empty: false,
  };
}

/* ------------------------------------------------------- in-progress view --- */

export interface DraftsAnswer {
  leadStrong: string;
  leadRest: string;
}

/**
 * The in-progress (CRM draft) view's own sentence. Drafts are the one thing on
 * this screen the store has never seen, and the wording has to say so — an
 * operator who reads "14 orders" here and goes looking for them in WooCommerce
 * will not find them.
 */
export function draftsAnswer(count: number): DraftsAnswer {
  if (count <= 0) {
    return {
      leadStrong: "Nothing in progress.",
      leadRest: "Orders you assemble in the CRM wait here until you create them in the store.",
    };
  }
  return {
    leadStrong: `${orders(count)} being built in the CRM.`,
    leadRest: "They exist only here until you create them in your store — none of them has reached WooCommerce yet.",
  };
}
