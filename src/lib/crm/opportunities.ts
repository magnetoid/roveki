/**
 * Sales opportunity prompts (§11) — deterministic commercial signals derived
 * from the profile data, each with a recommended action. The rule-based
 * counterpart to the AI summary; needs no external services.
 */
import { formatDays, formatDate, toNumber } from "@/lib/format";
import type { CustomerProfile } from "./customer-profile";

export type OppLevel = "high" | "medium" | "info";

export interface Opportunity {
  level: OppLevel;
  title: string;
  action: string;
}

// Must match the canonical RFM labels from scoring.ts (RFM_MATRIX) — the segment
// is "Loyal Customers", not "Loyal", so the short form never matched.
const VIP_SEGMENTS = ["Champions", "Loyal Customers", "Can't Lose Them"];

/**
 * With the online store off, every prompt drawn from order data (reorder
 * timing, lifecycle, spend, refunds, margin) is left out; the ones that come
 * from tags, logged complaints and ownership remain.
 */
export function computeOpportunities(
  p: CustomerProfile,
  tags: string[],
  complaintCount = 0,
  storeOn = true,
): Opportunity[] {
  const s = p.summary;
  const out: Opportunity[] = [];
  const isVip = s.frequencyBand === "frequent_vip" || VIP_SEGMENTS.includes(s.rfmSegment ?? "");
  const doNotContact = tags.includes("Do not contact");
  const recencyDays = toNumber(s.recencyDays) ?? 0;
  const mScore = toNumber(s.mScore) ?? 0;
  const lapsedOrChurned = s.lifecycleStage === "Lapsed" || s.lifecycleStage === "Churned";
  const overdueProducts = p.products
    .filter((x) => x.dueStatus === "overdue")
    .map((x) => x.productName ?? `#${x.productId}`)
    .slice(0, 3);

  if (doNotContact) {
    out.push({
      level: "high",
      title: "Do not contact",
      action: "This account is tagged do-not-contact — do not send marketing outreach.",
    });
  }

  // Reorder timing
  if (storeOn && s.reorderStatus === "overdue" && !doNotContact) {
    const prod = overdueProducts.length ? ` (overdue on ${overdueProducts.join(", ")})` : "";
    out.push({
      level: "high",
      title: "Reorder overdue",
      action: `Usually reorders every ${formatDays(s.medianInterpurchaseDays)}; last order ${formatDays(s.recencyDays)} ago${prod}. Send a reorder reminder or call.`,
    });
  } else if (storeOn && s.reorderStatus === "due_soon" && !doNotContact) {
    out.push({
      level: "medium",
      title: "Reorder due soon",
      action: `Predicted next order ${formatDate(s.predictedNextOrderAt)}. A proactive nudge now can pull it forward.`,
    });
  }

  // High-value at risk
  if (storeOn && isVip && (s.lifecycleStage === "At-Risk") && !doNotContact) {
    out.push({
      level: "high",
      title: "High-value customer at risk",
      action: "A VIP is slipping — prioritise a personal call and a retention offer.",
    });
  }

  // Lapsed / churned win-back
  if (storeOn && lapsedOrChurned && !doNotContact) {
    out.push({
      level: isVip ? "high" : "medium",
      title: isVip ? "Lapsed VIP — win back" : "Lapsed — win back",
      action: `No order in ${formatDays(s.recencyDays)}. Send a win-back message or a returning-customer offer.`,
    });
  }

  // One-time buyer — convert to repeat
  if (storeOn && s.frequencyBand === "one_time" && (toNumber(s.paidOrdersCount) ?? 0) >= 1 && !doNotContact) {
    out.push({
      level: "info",
      title: "One-time buyer",
      action: "Convert to a repeat customer with a first-reorder nudge for what they bought.",
    });
  }

  // Tag-driven prospects
  if (tags.includes("Roveki prospect") && !doNotContact) {
    out.push({
      level: "medium",
      title: "Potential Roveki customer",
      action: "Send Roveki education and offer a sample to support trial.",
    });
  }
  if (tags.includes("Needs training") && !doNotContact) {
    out.push({
      level: "info",
      title: "Training opportunity",
      action: "Invite to a product training session.",
    });
  }

  // Buys (competitor) filler but not Roveki (§5 competitor-switching, §11) —
  // a filler buyer who hasn't moved to our own Roveki line.
  if (tags.includes("Filler buyer") && !tags.includes("Roveki user") && !doNotContact) {
    out.push({
      level: "medium",
      title: "Filler buyer — not on Roveki",
      action: "Buys filler but hasn't switched to Roveki. Pitch Roveki as a switch and offer a sample.",
    });
  }

  // VIP gone quiet (§23) — explicit "VIP hasn't ordered in 45+ days", earlier
  // than the lifecycle-based at-risk/lapsed prompts above.
  if (storeOn && isVip && recencyDays >= 45 && !["At-Risk", "Lapsed", "Churned"].includes(s.lifecycleStage ?? "") && !doNotContact) {
    out.push({
      level: "high",
      title: "VIP quiet 45+ days",
      action: `VIP hasn't ordered in ${formatDays(s.recencyDays)} — check in before the account slips.`,
    });
  }

  // High spend, low recent activity (§11) — a valuable account going quiet that
  // isn't already flagged lapsed/churned.
  if (storeOn && mScore >= 4 && recencyDays >= 60 && !lapsedOrChurned && !isVip && !doNotContact) {
    out.push({
      level: "medium",
      title: "High spend, low recent activity",
      action: `Top-tier spender but no order in ${formatDays(s.recencyDays)}. Re-engage before they slip.`,
    });
  }

  // NOTE: "back in stock" and "inactive since a price change" prompts are deferred —
  // they need a WooCommerce stock-status sync and price-change event tracking
  // respectively, neither of which is available yet.

  // Repeated complaints/issues (§15) — refunded/cancelled/failed in the last 180 days.
  const since = Date.now() - 180 * 86_400_000;
  const issues = !storeOn ? 0 : p.orders.filter((o) => {
    const recent = o.dateCreated ? new Date(o.dateCreated).getTime() >= since : false;
    const isIssue =
      o.status === "refunded" ||
      o.status === "cancelled" ||
      o.status === "failed" ||
      (Number(o.refundedTotal) || 0) > 0;
    return recent && isIssue;
  }).length;
  if (issues >= 3) {
    out.push({
      level: "high",
      title: "Repeated issues",
      action: `${issues} refunds/cancellations in the last 6 months — check delivery/quality and follow up personally.`,
    });
  } else if (issues >= 1) {
    out.push({
      level: "info",
      title: "Recent issue",
      action: `${issues} refund/cancellation in the last 6 months — worth a quick check-in.`,
    });
  }

  // Repeated logged complaints (§15) — typed complaints table, last 6 months.
  // N>=2 is a warning prompt with a recommended recovery action.
  if (complaintCount >= 2) {
    out.push({
      level: "high",
      title: "Repeated complaints",
      action: `${complaintCount} complaints logged in the last 6 months — review the account, fix the root cause and call to recover the relationship.`,
    });
  }

  // Margin warning (§16) — spends but on low-margin/discounted stock.
  if (storeOn && p.profitability && p.profitability.marginPct != null && p.profitability.marginPct < 15) {
    out.push({
      level: "medium",
      title: "Low margin",
      action: `Avg margin is ${p.profitability.marginPct.toFixed(0)}% — mostly low-margin or discounted stock. Review pricing or steer to higher-margin lines.`,
    });
  }

  // Ownership
  if (s.ownerUserId == null) {
    out.push({
      level: "info",
      title: "No account manager",
      action: "Assign an owner so this account is actively managed.",
    });
  }

  const rank: Record<OppLevel, number> = { high: 0, medium: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}
