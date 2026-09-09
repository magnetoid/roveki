/**
 * In-app knowledge base for Roveki — the operating manual for a UK B2B
 * skincare & aesthetics distributor (dermadirect.co.uk) selling to clinics,
 * prescribers, nurses, doctors, academies and wholesale/distributor accounts.
 *
 * It explains what every metric and segment means and *why*, the ways to reach
 * an account, ready-to-run campaign strategies (plays), concrete automation
 * recipes you can build in the in-app engine, a channel guide, how to grow each
 * account type, and the operating tips that keep sends safe and on-target.
 *
 * Rendered by the Strategy section of the in-app guides (/help/strategy), which
 * embeds these exports rather than copying them — so there is one source and the
 * guides cannot drift from what the app actually uses.
 *
 * `PLAYS` + `segmentPlay()` also drive the strategy card on each segment's
 * detail page, INCLUDING as the graceful-off fallback when AI is unconfigured
 * (src/lib/segments/strategy.ts). That copy is live user-facing text — edit it
 * as carefully as anything rendered from the database.
 *
 * All money figures are GBP, ex-VAT.
 */

/* ----------------------------- Concepts (why) ---------------------------- */

export interface Concept {
  title: string;
  what: string;
  why: string;
}

export const CONCEPTS: Concept[] = [
  {
    title: "RFM score",
    what: "Every account is graded 1–5 on Recency (how recently it ordered), Frequency (how often) and Monetary (ex-VAT spend), then placed in a named bucket — Champions, Loyal Customers, At Risk, Hibernating and so on.",
    why: "It tells you who deserves what. Don't burn margin on a Champion who'd reorder anyway; do send a save offer to a proven account slipping toward At Risk.",
  },
  {
    title: "Lifecycle stage",
    what: "Where an account sits in its journey — New, Active, At-Risk, Lapsed, Churned — based on how long since its last order against its own buying tenure.",
    why: "RFM ranks value; lifecycle tracks timing. A high-value clinic that is lapsing is your single most urgent save.",
  },
  {
    title: "Frequency bands",
    what: "Buckets by paid order count: one-time, occasional (2–3), regular (4–8), frequent/VIP (9+).",
    why: "Occasional accounts are the prime target to convert into regular, standing-order customers — the biggest growth lever in a distribution book.",
  },
  {
    title: "Health score",
    what: "A 0–100 blend of the R/F/M scores, knocked down when a reorder is overdue. It rolls up to a status: VIP, Healthy, Needs attention, At risk or Churned.",
    why: "One glanceable number for triage. It's how 'My Day' and auto-tasks decide which accounts surface for a call before they go quiet.",
  },
  {
    title: "Reorder cycle & predicted next order",
    what: "For consumables (cleansers, sunscreen, supplements), the typical number of days between repeat purchases, used to predict when an account will run out — overdue, due soon (≤7 days) or coming up (≤14 days).",
    why: "A 'you're running low' message at the right moment converts far better than a random promo — and it stops the clinic topping up from a competitor.",
  },
  {
    title: "Engagement band",
    what: "How reachable an account actually is right now — highly / moderately / not engaging — derived from recent Omnisend email activity (last 90 days) and on-site behaviour (last 60 days). Special states cover unsubscribed, SMS-only and WhatsApp-only.",
    why: "Spend effort where it lands. An unsubscribed contact needs a different channel, not another email; a WhatsApp-only clinic owner needs a WhatsApp, not a newsletter.",
  },
  {
    title: "Cohorts",
    what: "Accounts grouped by the month of their first order, tracked by how many reorder within 30 / 60 / 90 / 180 days.",
    why: "It measures whether onboarding works. A weak 30-day repeat rate means your post-first-order experience needs a stronger second-order nudge.",
  },
  {
    title: "Product affinity",
    what: "'Accounts that bought A also bought B' — co-purchase strength between products and brands.",
    why: "Powers cross-sell and brand adoption: recommend the line a buyer of one product reliably reaches for next (e.g. a filler buyer adding skin boosters).",
  },
  {
    title: "Samples → conversion",
    what: "Samples sent to an account are logged with a converted flag, so you can see which trials turned into paid orders and which are still open.",
    why: "Sampling is how new brands like Prodermis and Lumi Eyes get into a clinic. Tracking conversion tells you which follow-ups to chase and which reps' samples actually sell.",
  },
  {
    title: "Training & eligibility",
    what: "Training records hold the courses an account has completed and the products they're allowed to buy as a result.",
    why: "Aesthetics products are often prescriber- or training-gated. Eligibility keeps offers compliant — never pitch a product an account isn't cleared to purchase.",
  },
  {
    title: "Why ex-VAT",
    what: "Money figures use line-item totals before tax, not the tax-inclusive order total.",
    why: "Pre-tax product revenue is the apples-to-apples number for comparing accounts and products. Per-account trade terms live separately in the agreed-pricing note.",
  },
  {
    title: "Why median, not average",
    what: "Reorder timing uses the median gap between orders, not the mean.",
    why: "One freak 300-day gap wrecks an average. The median ignores outliers, so predicted dates stay realistic.",
  },
  {
    title: "Confidence (n)",
    what: "Every median cycle shows the number of intervals behind it; a small n is flagged amber.",
    why: "A '45-day cycle' from 3 orders is a guess; from 53 it's solid. Don't automate sends on shaky numbers.",
  },
  {
    title: "Opportunities & next action",
    what: "The customer record surfaces inferred signals — reorder overdue, at-risk VIP, high recent spend, browsed-but-didn't-buy, second-order candidate — alongside an AI-suggested next action.",
    why: "It turns raw analytics into a to-do. You work the signal, not the spreadsheet.",
  },
];

/* ----------------------------- Ways to target ---------------------------- */

export interface TargetingWay {
  title: string;
  how: string;
  bestFor: string;
}

export const TARGETING_WAYS: TargetingWay[] = [
  {
    title: "In-app automation (the engine)",
    how: "Build an automation under Automation: pick a trigger (a segment, an event like reorder-due / lifecycle-change / tag-added, or manual) then an ordered list of steps — send message, wait, condition, add tag, create task. The CRM sends and tracks each account's progress itself.",
    bestFor: "Replenishment drips, onboarding, win-back and sample follow-ups — anything that should run as a multi-step sequence the moment an account qualifies.",
  },
  {
    title: "Approval-first sending",
    how: "Leave an automation's auto-send off and every message lands in the Approvals queue as a draft for a human to review, edit or skip before it goes. Flip auto-send on once the flow has proven itself.",
    bestFor: "New flows, high-value accounts, and anything where a rep should eyeball the message before a clinic receives it.",
  },
  {
    title: "One-off message from the record",
    how: "From a customer or the Inbox, send a personal email / SMS / WhatsApp. Consent is checked at the moment of sending.",
    bestFor: "1:1 account management — a personal restock nudge, a thank-you, answering a query.",
  },
  {
    title: "Manual enrolment",
    how: "Hand-pick accounts (or a whole segment) into an automation with a manual trigger.",
    bestFor: "Running a proven sequence over a list you curated — a launch shortlist, a region, a set of lapsed VIPs.",
  },
  {
    title: "Push a segment to Omnisend (tags + properties)",
    how: "Dry-run, then push a segment to Omnisend as a tag (e.g. seg:rfm-champions) plus custom properties (roveki_rfm_segment, roveki_predicted_next_order, roveki_reorder_status…). Trigger an Omnisend automation on the tag, or filter a campaign by it.",
    bestFor: "Reusing Omnisend's own flows and broadcasts while the CRM does the analytics Omnisend can't.",
  },
  {
    title: "Property personalisation",
    how: "Those custom properties become dynamic content inside any email — 'your {product} is due around {date}', 'you're a {rfm_segment} account'.",
    bestFor: "Making any send feel 1:1 without building a separate flow per account.",
  },
  {
    title: "Suppression / exclusion",
    how: "Exclude buckets from a send — skip Hibernating/Lost to protect deliverability, honour 'Do not contact' and 'Do not discount', and never email an unsubscribed contact.",
    bestFor: "Protecting inbox reputation and trade margin. Consent and do-not-contact are enforced automatically at send time.",
  },
  {
    title: "Ad audiences (CSV)",
    how: "Export a segment as CSV and upload it to Meta / Google as a Custom Audience, then seed Lookalikes from your best accounts.",
    bestFor: "Reaching existing accounts — and prospecting similar clinics — beyond the inbox.",
  },
];

/* ----------------------------- Strategies (plays) ------------------------ */

export type PlayKey =
  | "replenishment"
  | "winback"
  | "reactivation"
  | "vip_loyalty"
  | "second_purchase"
  | "subscription"
  | "cross_sell"
  | "big_spender"
  | "nurture";

export interface Play {
  key: PlayKey;
  name: string;
  whatItIs: string;
  whyItMatters: string;
  howToTarget: string;
  channel: string;
  timing: string;
  offer: string;
  /** Which segment(s) / signal puts an account into this play. */
  signals?: string;
  /** A concrete sequence to build in the in-app automation engine. */
  build?: string[];
  /** Field-tested do's. */
  tips?: string[];
  /** The most common way this play goes wrong. */
  pitfall?: string;
  /** The one number that tells you it's working. */
  kpi?: string;
}

export const PLAYS: Record<PlayKey, Play> = {
  replenishment: {
    key: "replenishment",
    name: "Replenishment reminder",
    whatItIs: "Accounts whose predicted reorder date for a consumable has arrived or passed — overdue or due-soon.",
    whyItMatters:
      "Catching a clinic exactly as it runs out is the highest-converting message there is, and it blocks a competitor from winning the refill.",
    howToTarget:
      "Trigger on the reorder-due event (or a 'Due to reorder' segment) and personalise with the product and predicted date. Reach them at ~80% of their own median cycle — just before empty.",
    channel: "WhatsApp or SMS (time-sensitive), email as the fallback",
    timing: "≈80% of the median cycle; a second nudge once overdue.",
    offer: "Lead with convenience (one-click reorder / standing order); add a small incentive only once genuinely overdue.",
    signals: "reorder_status = due_soon or overdue · consumable categories (cleansers, sunscreen, supplements)",
    build: [
      "Trigger — Event: reorder due",
      "Condition — is this a contactable account? (else skip to end)",
      "Send — WhatsApp/SMS: 'Running low on {product}? Reorder in one tap.'",
      "Wait — 3 days",
      "Condition — still no order? → continue, else skip to end",
      "Send — Email: reorder link + a modest overdue incentive",
      "Create task — flag the account for a rep call if still no order",
    ],
    tips: [
      "Trust confidence (n): only automate when the cycle rests on enough orders.",
      "Use the account's own cadence as proof — 'you usually reorder every ~6 weeks'.",
    ],
    pitfall: "Firing on a one-time buyer with no real cycle — predicted dates from thin data are guesses.",
    kpi: "Reorder rate before the predicted date; share of overdue accounts recovered.",
  },
  winback: {
    key: "winback",
    name: "Win-back (high-value lapsing)",
    whatItIs: "Proven accounts whose recency has slipped — At Risk / Can't Lose Them / Lapsed, especially frequent/VIP buyers.",
    whyItMatters:
      "They already trust you; re-activating a known clinic is far cheaper than winning a new one, and these are your highest-value accounts at risk.",
    howToTarget:
      "A 2–3 step series triggered on the segment, leading with 'we've missed you' and best-sellers before any discount; escalate only if they stay quiet.",
    channel: "Email first, then SMS/WhatsApp on the final step",
    timing: "Starts the moment they're tagged; space steps 3–5 days apart.",
    offer: "Escalating: reminder → 10% → 15% / free delivery on the last touch.",
    signals: "RFM At Risk / Can't Lose Them / Lapsed · frequency band regular or frequent_vip",
    build: [
      "Trigger — Segment: At Risk + frequent/VIP",
      "Send — Email: 'We've missed you' + best-sellers, no discount",
      "Wait — 4 days",
      "Condition — ordered since? → skip to end",
      "Send — Email: a reason to return (new line, restock, modest offer)",
      "Wait — 4 days",
      "Condition — still nothing? → SMS/WhatsApp final touch + create task for the rep",
    ],
    tips: [
      "Hand the rep a task on the last step — a personal call beats a fourth email for a £-heavy account.",
      "Open with value and recognition; the discount is the safety net, not the hook.",
    ],
    pitfall: "Opening with the biggest discount trains good accounts to lapse on purpose.",
    kpi: "Reactivation rate within 30 days; revenue recovered vs. discount given.",
  },
  reactivation: {
    key: "reactivation",
    name: "Last-chance reactivation",
    whatItIs: "Long-dormant, low-value contacts — Hibernating / Lost / Churned.",
    whyItMatters: "Emailing dead contacts hurts deliverability for everyone else. Make one last push, then suppress.",
    howToTarget: "A single 'still want to hear from us?' email; if there's no engagement, exclude them from future sends.",
    channel: "Email only",
    timing: "One attempt, then suppress.",
    offer: "A strong one-time incentive or a preference re-opt-in.",
    signals: "RFM Hibernating / Lost · lifecycle Churned · engagement band not engaging",
    build: [
      "Trigger — Segment: Hibernating / Lost",
      "Send — Email: 'Still want to hear from us?' + one-time offer",
      "Wait — 7 days",
      "Condition — engaged or ordered? → add tag 'reactivated', else add tag to suppress from future broadcasts",
    ],
    tips: ["Keep the list small and infrequent — this play protects the sender reputation that every other play relies on."],
    pitfall: "Repeatedly blasting unengaged contacts; one attempt, then stop.",
    kpi: "Re-engagement rate on the single send; reduction in hard bounces / spam complaints.",
  },
  vip_loyalty: {
    key: "vip_loyalty",
    name: "VIP & loyalty",
    whatItIs: "Your best, most loyal, highest-spending accounts — Champions / Loyal Customers / VIP clinics and academies.",
    whyItMatters: "A small group drives most revenue. Protect and deepen the relationship — don't train them to wait for discounts.",
    howToTarget:
      "Recognition over markdowns: early access to new lines (Prodermis, Lumi Eyes), free samples, training places, a founder thank-you, referral asks.",
    channel: "Email (VIP tone), occasional WhatsApp for early access",
    timing: "Ongoing; around launches and post-purchase.",
    offer: "Status & perks — early access, gifts, training, referral rewards — not price cuts.",
    signals: "RFM Champions / Loyal Customers · frequency_band frequent_vip · health status VIP · tag 'VIP'",
    build: [
      "Trigger — Segment: Champions / VIP",
      "Add tag — 'VIP' (so suppression and do-not-discount rules apply everywhere)",
      "Send — Email: early access / exclusive bundle / training invite",
      "Create task — rep to offer a personal account review or sample pack",
    ],
    tips: [
      "Tag these accounts 'Do not discount' so no broadcast undercuts their trade terms.",
      "Offer training and samples — adoption deepens the relationship more than a coupon.",
    ],
    pitfall: "Including VIPs in generic discount blasts — it erodes both margin and status.",
    kpi: "Retention and share-of-wallet of the VIP cohort; referrals generated.",
  },
  second_purchase: {
    key: "second_purchase",
    name: "Second-order nudge",
    whatItIs: "New trade accounts and one-time buyers who haven't reordered yet.",
    whyItMatters: "The second order is the hardest and most pivotal — a repeat account is worth multiples of a one-timer.",
    howToTarget:
      "Post-purchase education plus a cross-category nudge based on what they bought; a gentle prompt ~2–3 weeks after the first order.",
    channel: "Email",
    timing: "Days 14–30 after the first order.",
    offer: "How-to / protocol content + a small 'complete the range' incentive.",
    signals: "lifecycle New · frequency_band one_time · cohort still inside its 30-day window",
    build: [
      "Trigger — Event: lifecycle change → New (or a 'one order, no repeat' segment)",
      "Wait — 14 days",
      "Condition — ordered again? → skip to end",
      "Send — Email: how to get the most from what they bought + a natural next product",
      "Wait — 7 days",
      "Condition — still no repeat? → create task for the rep to check in",
    ],
    tips: ["Lead with protocol/education for the product they already bought — usefulness earns the second order."],
    pitfall: "Pushing an unrelated promo before they've succeeded with the first purchase.",
    kpi: "30/60-day repeat rate by cohort.",
  },
  subscription: {
    key: "subscription",
    name: "Standing order (auto-replenish)",
    whatItIs: "Occasional and regular buyers of consumables on a steady, predictable rhythm.",
    whyItMatters: "Turning a predictable reorder into an agreed standing order locks in retention and lifetime value.",
    howToTarget: "Pitch a standing / scheduled reorder for the product they rebuy, using their own cadence as the proof point.",
    channel: "Email, with a WhatsApp nudge near the due date",
    timing: "Just before their next predicted order.",
    offer: "A standing-order discount and free delivery for committing to a cadence.",
    signals: "frequency_band occasional or regular · a stable median reorder cycle with good confidence (n)",
    build: [
      "Trigger — Segment: regular consumable buyers with a stable cycle",
      "Send — Email: 'Put {product} on a standing order' using their own ~cadence",
      "Wait — until ~80% of the cycle",
      "Condition — set up / ordered? → skip to end, else send a one-tap reorder reminder",
    ],
    tips: ["There's no recurring billing — frame it as an agreed reorder cadence the rep confirms, captured in the account's pricing note."],
    pitfall: "Pitching a cadence to an account whose interval is still a guess (low n).",
    kpi: "Share of consumable accounts on an agreed standing cadence; lift in their reorder frequency.",
  },
  cross_sell: {
    key: "cross_sell",
    name: "Cross-sell / brand adoption",
    whatItIs: "Buyers of one product, brand or category who haven't tried the natural next line.",
    whyItMatters: "Widening the number of lines an account carries is one of the strongest retention signals in distribution.",
    howToTarget:
      "Use product affinity and brand tags to recommend the line buyers reliably reach for next (e.g. Prodermis user → Lumi Eyes; filler buyer → skin boosters); exclude what they already stock and anything they're not trained for.",
    channel: "Email",
    timing: "After the related purchase, or woven into regular flows.",
    offer: "Bundle or 'pairs well with' framing — sample first if it's a new brand.",
    signals: "tags like 'Prodermis user' / 'Filler buyer' · product-affinity segments · excludes existing lines & untrained products",
    build: [
      "Trigger — Tag added: 'Prodermis user' (or a product-buyers segment)",
      "Condition — already a 'Lumi Eyes user'? → skip to end",
      "Condition — eligible / trained for the line? → continue",
      "Send — Email: 'Pairs well with…' + an offer to send a sample",
      "Create task — rep to follow up the sample and log conversion",
    ],
    tips: [
      "Open the door with a sample on a new brand, then chase the converted flag.",
      "Respect training eligibility — never pitch a line the account isn't cleared to buy.",
    ],
    pitfall: "Recommending a line they already stock, or one they're not allowed to purchase.",
    kpi: "Lines-per-account / categories-per-account; sample-to-order conversion.",
  },
  big_spender: {
    key: "big_spender",
    name: "High-value exclusive",
    whatItIs: "Top accounts by ex-VAT lifetime value or recent-window spend (top 10–20%).",
    whyItMatters: "Concentrating attention on the accounts that already spend the most yields the best return per hour.",
    howToTarget: "Exclusive early access, premium bundles, training places, or a personal review from the rep or founder.",
    channel: "Email + WhatsApp",
    timing: "Around launches and seasonal peaks.",
    offer: "Exclusivity over discount — VIP-only products, bundles and training.",
    signals: "value segments (high CLV ex-VAT, or >£300 in the last 90 days) · health status VIP",
    build: [
      "Trigger — Segment: big spenders (recent or lifetime)",
      "Send — Email/WhatsApp: first access to a new line or premium bundle",
      "Create task — rep to book a quarterly account review",
    ],
    tips: ["Pair the offer with a sample pack and a training place — high spenders adopt new ranges fastest."],
    pitfall: "Treating them like the broadcast list — they expect to be recognised, not blasted.",
    kpi: "Revenue retention and growth of the top decile; review meetings booked.",
  },
  nurture: {
    key: "nurture",
    name: "Nurture & educate",
    whatItIs: "Promising / Potential Loyalist / Needs Attention accounts — engaged but not yet loyal.",
    whyItMatters: "The right education and credibility push these middle accounts up toward regular and VIP.",
    howToTarget: "Clinical evidence, protocols, social proof and gentle product reminders; build the habit and the trust before pushing offers.",
    channel: "Email",
    timing: "A steady cadence between purchases.",
    offer: "Value-first content (protocols, case studies, training); light, occasional incentives.",
    signals: "RFM Promising / Potential Loyalist / Needs Attention · lifecycle Active but mid-value",
    build: [
      "Trigger — Segment: Promising / Potential Loyalist",
      "Send — Email: clinical evidence / protocol for a line they've shown interest in",
      "Wait — 7 days",
      "Condition — engaged? → invite to training or a webinar, else keep to a light cadence",
    ],
    tips: ["In B2B, credibility sells: protocols, evidence and training outperform discounts for this group."],
    pitfall: "Jumping straight to offers before you've earned trust with useful content.",
    kpi: "Movement from mid RFM into Loyal/Champions over a quarter.",
  },
};

/** Map a segment (by slug/category) to its recommended strategy. */
export function segmentPlay(category: string | null, slug: string): Play {
  if (/product-due|replenish/.test(slug)) return PLAYS.replenishment;
  if (/at-risk|cant-lose|lapsed/.test(slug)) return PLAYS.winback;
  if (/hibernating|lost|churned/.test(slug)) return PLAYS.reactivation;
  if (/champions|rfm-loyal|value-vip|freq-vip/.test(slug)) return PLAYS.vip_loyalty;
  if (/big-spender/.test(slug)) return PLAYS.big_spender;
  if (/new|one-time/.test(slug)) return PLAYS.second_purchase;
  if (/occasional|regular/.test(slug)) return PLAYS.subscription;
  if (/product-buyers|product-repeat|crosssell/.test(slug)) return PLAYS.cross_sell;
  if (/potential|promising|needs-attention/.test(slug)) return PLAYS.nurture;
  if (category === "value") return PLAYS.big_spender;
  if (category === "product") return PLAYS.cross_sell;
  if (category === "replenishment") return PLAYS.replenishment;
  return PLAYS.nurture;
}

/* ------------------------------- Workflow -------------------------------- */

export const WORKFLOW: { step: string; detail: string }[] = [
  { step: "Sync", detail: "Pull WooCommerce orders & customers and enrich from Omnisend; recompute turns it all into per-account analytics." },
  { step: "Spot", detail: "Work 'My Day' and the customer record — due reorders, at-risk VIPs and opportunities are surfaced for you, and auto-tasks chase the rest." },
  { step: "Segment", detail: "Pick a prebuilt segment or build a custom one (rules or plain-English AI) with a live count." },
  { step: "Engage", detail: "Build an in-app automation (trigger → steps) that sends itself, or push the segment to Omnisend as tags + properties." },
  { step: "Approve", detail: "With approval-first on, review, edit or skip each draft send; do-not-contact and unsubscribe are enforced at send time." },
  { step: "Measure", detail: "Watch repeat-rate by cohort, campaign stats and health-score movement; the scheduler keeps analytics and tags fresh." },
];

/* -------------------------- Automation recipes --------------------------- */

export interface AutomationRecipe {
  name: string;
  when: string;
  trigger: string;
  steps: string[];
  note: string;
}

export const AUTOMATION_RECIPES: AutomationRecipe[] = [
  {
    name: "Replenishment drip",
    when: "A consumable account is about to run out.",
    trigger: "Event — reorder due",
    steps: [
      "Condition — contactable? (else end)",
      "Send — WhatsApp/SMS: one-tap reorder for {product}",
      "Wait — 3 days",
      "Condition — ordered? → end",
      "Send — Email: reminder + modest overdue incentive",
      "Create task — rep call if still no order",
    ],
    note: "Start at ~80% of the median cycle. Keep auto-send off until a dozen real sends look right.",
  },
  {
    name: "New trade account onboarding",
    when: "A clinic places its first order.",
    trigger: "Event — lifecycle change → New",
    steps: [
      "Send — Email: welcome + how to order, protocols, support",
      "Wait — 14 days",
      "Condition — ordered again? → end",
      "Send — Email: best next product for what they bought",
      "Create task — rep intro call / account review",
    ],
    note: "The whole game is the second order — measure this flow on 30-day repeat rate.",
  },
  {
    name: "Sample → conversion follow-up",
    when: "A sample was sent and hasn't converted.",
    trigger: "Manual — enrol accounts with an open sample",
    steps: [
      "Wait — 5 days",
      "Send — WhatsApp/Email: 'How did you get on with {sample}?'",
      "Wait — 4 days",
      "Condition — converted / ordered? → add tag 'user', else create task for the rep",
    ],
    note: "Sampling is how Prodermis / Lumi Eyes get into a clinic — chase the converted flag, don't let trials go cold.",
  },
  {
    name: "At-risk VIP save",
    when: "A frequent/VIP account starts slipping.",
    trigger: "Segment — At Risk + frequent/VIP",
    steps: [
      "Send — Email: 'We've missed you' + best-sellers (no discount)",
      "Wait — 4 days",
      "Condition — ordered? → end",
      "Send — SMS/WhatsApp: a reason to return",
      "Create task — rep to call personally",
    ],
    note: "High-value saves deserve a human on the last step — auto-send the early touches, hand the rep the close.",
  },
  {
    name: "Cross-sell / brand adoption",
    when: "A buyer of one brand hasn't tried the adjacent line.",
    trigger: "Tag added — e.g. 'Prodermis user'",
    steps: [
      "Condition — already uses the next line? → end",
      "Condition — trained / eligible? → continue",
      "Send — Email: 'Pairs well with…' + offer a sample",
      "Create task — rep to follow the sample",
    ],
    note: "Exclude lines they already stock and anything they're not cleared to buy.",
  },
  {
    name: "Last-chance reactivation",
    when: "A contact has gone fully dormant.",
    trigger: "Segment — Hibernating / Lost",
    steps: [
      "Send — Email: 'Still want to hear from us?' + one-time offer",
      "Wait — 7 days",
      "Condition — engaged? → add tag 'reactivated', else suppress from broadcasts",
    ],
    note: "One attempt only. This flow exists to protect everyone else's deliverability.",
  },
];

/* ----------------------------- Channel guide ----------------------------- */

export interface ChannelGuide {
  channel: string;
  bestFor: string;
  avoid: string;
  tip: string;
}

export const CHANNELS: ChannelGuide[] = [
  {
    channel: "Email",
    bestFor: "Storytelling, education, clinical evidence, onboarding, win-back and VIP — anything that needs room.",
    avoid: "Anything genuinely urgent — inbox latency makes it the wrong tool for a same-day restock.",
    tip: "Personalise with the pushed properties ({rfm_segment}, predicted reorder date) and keep VIPs out of discount blasts.",
  },
  {
    channel: "SMS",
    bestFor: "Urgent, time-sensitive nudges — overdue restock, a flash window, an order issue.",
    avoid: "Long content, education and anything not time-critical.",
    tip: "Keep it short, include a one-tap reorder link, and respect 'Phone preferred'.",
  },
  {
    channel: "WhatsApp",
    bestFor: "High-touch B2B relationships — clinic owners live on WhatsApp. Great for reorders, account management and sample follow-ups.",
    avoid: "Cold, untargeted blasts — it's a relationship channel, not a megaphone.",
    tip: "Honour the 'WhatsApp preferred' tag; it's typically the highest-response channel for trade accounts.",
  },
  {
    channel: "Telegram",
    bestFor: "Internal team alerts and notifications — not customer-facing outreach.",
    avoid: "Customer sends — there's no per-recipient consent on a broadcast channel.",
    tip: "Use it to alert the team (new high-value order, failed sync), not to message clinics.",
  },
];

/* ------------------------- Account types & levers ------------------------ */

export interface AccountPlay {
  type: string;
  whatTheyAre: string;
  lever: string;
}

export const ACCOUNT_TYPES: AccountPlay[] = [
  {
    type: "Clinic",
    whatTheyAre: "Buys stock for treatment rooms and retail shelves.",
    lever: "Replenishment + retail-shelf bundles + training; keep consumables on an agreed reorder cadence.",
  },
  {
    type: "Prescriber / Doctor / Nurse",
    whatTheyAre: "Prescribes and recommends; often gates which products can be supplied.",
    lever: "Clinical evidence, protocols and training eligibility; lead brand adoption with samples for cleared lines.",
  },
  {
    type: "Academy / Trainer",
    whatTheyAre: "Trains other practitioners — a multiplier on demand.",
    lever: "Bulk supply, co-marketing, early access and referral rewards; their students become future accounts.",
  },
  {
    type: "Wholesale / Distributor",
    whatTheyAre: "Resells into its own network.",
    lever: "Agreed pricing tiers, volume, territory and standing orders; manage terms via the pricing note and 'Do not discount'.",
  },
];

/* ------------------------------ Tips & tricks ---------------------------- */

export interface Tip {
  title: string;
  body: string;
}

export const TIPS: Tip[] = [
  {
    title: "Start approval-first",
    body: "Leave auto-send off on a new automation. Review the first batch of drafts in Approvals; only flip auto-send on once a flow has proven itself on real accounts.",
  },
  {
    title: "Consent is enforced at send time",
    body: "'Do not contact' (all channels) and email unsubscribe are re-checked the moment a message is about to go — so you can enrol broadly without leaking to suppressed accounts.",
  },
  {
    title: "Don't discount your Champions",
    body: "Tag the best accounts 'Do not discount' and 'VIP'. Recognition, early access and training beat markdowns and protect trade margin.",
  },
  {
    title: "Time replenishment to ~80% of the cycle",
    body: "Reach a consumable account just before it runs out, on WhatsApp or SMS — that's when the reorder is in play and a competitor isn't.",
  },
  {
    title: "Respect confidence (n)",
    body: "A reorder cycle from three orders is a guess. Don't automate sends on thin data — the amber flag is telling you to wait for more history.",
  },
  {
    title: "Protect deliverability",
    body: "Give Hibernating/Lost one last-chance email, then suppress. Sending to dead contacts hurts inbox placement for every other play.",
  },
  {
    title: "Lead brand adoption with samples + training",
    body: "Log the sample, watch the converted flag, follow up. Gate prescriber and clinic sends on training eligibility so every pitch is compliant.",
  },
  {
    title: "Use the right channel for the account",
    body: "Clinic owners answer WhatsApp; honour 'WhatsApp preferred' / 'Phone preferred'. Email is for depth, SMS/WhatsApp for urgency.",
  },
  {
    title: "Everything is ex-VAT",
    body: "Compare accounts and products on pre-tax revenue. Per-account trade terms live in the agreed-pricing note, not in the headline numbers.",
  },
  {
    title: "Let the cron do the chasing",
    body: "Auto-tasks raise follow-ups for at-risk VIPs, quiet VIPs and overdue reorders; the scheduler keeps analytics and tags fresh. Work your 'My Day' list and the system surfaces the rest.",
  },
  {
    title: "Step bodies are snapshotted",
    body: "An automation snapshots each message at save time, so editing or deleting a template later won't break a sequence that's already mid-flight.",
  },
  {
    title: "Measure repeat-rate by cohort",
    body: "It's the truest signal of whether onboarding and replenishment are actually working — watch the 30/60/90-day reorder rate move.",
  },
];
