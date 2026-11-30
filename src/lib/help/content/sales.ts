/**
 * Sales — finding, progressing and closing business.
 *
 * The delicate article here is quote-to-order. It documents the ONE exception to
 * this app's read-only posture (ADR 0026), and the honest framing matters: the
 * exception is narrow, off by default, and does not touch the shop's public API.
 * /about once claimed the app could never write to the shop at all; that claim
 * became false the day quotes could become orders, and nothing caught it. Say
 * what is true, including the limits.
 */
import { type HelpSection, p, h, ul, steps, note, tip, warn, safe, table, go } from "../types";

export const SECTION_SALES: HelpSection = {
  id: "sales",
  title: "Selling",
  summary: "Finding new business, working deals, quoting, and winning back accounts.",
  icon: "RiShakeHandsLine",
  articles: [
    {
      slug: "find-new-leads",
      title: "Find new leads",
      summary: "Search the map for businesses, enrich them, and bring them in as contacts.",
      keywords: ["leads", "prospecting", "lead finder", "places", "enrich", "new business", "map"],
      gates: [{ kind: "plugin", id: "leadfinder" }, { kind: "role", min: "sales" }],
      routes: ["/leads"],
      related: ["the-contact-record", "run-a-deal", "consent-and-contact-rules"],
      body: [
        p(
          "Lead Finder is for business you don't have yet. You search an area and a type of business, it finds them on the map, and it tries to fill in the details you'd otherwise hunt for by hand.",
        ),
        h("how", "How it goes"),
        steps(
          { do: "Search by area and business type.", at: "/leads" },
          { do: "Review the results — you decide what's worth keeping." },
          { do: "Enrich the ones you want.", then: "It looks for a website, contact details and company information." },
          { do: "Import as contacts.", then: "From then on they're ordinary contacts and everything else in the app works on them." },
        ),
        warn(
          "A found email is not permission to market",
          "Enrichment finds business contact details. Bringing someone in as a contact does not make them a marketing subscriber, and they must not be added to a campaign on that basis — [consent and contact rules](/help/reference/consent-and-contact-rules).",
        ),
        note(
          "Enrichment costs money per lookup",
          "The lookups run against paid services, so enrich deliberately rather than in bulk. That's why enrichment is a separate step from searching rather than automatic.",
        ),
      ],
    },
    {
      slug: "run-a-deal",
      title: "Work a deal through the pipeline",
      summary: "One opportunity, moving through stages, with a forecast that weights itself.",
      keywords: ["deals", "pipeline", "opportunity", "stage", "forecast", "kanban", "close", "won"],
      gates: [{ kind: "plugin", id: "deals" }, { kind: "role", min: "sales" }],
      routes: ["/deals"],
      related: ["quote-to-order", "the-contact-record", "find-new-leads"],
      body: [
        p(
          "A deal is a piece of business you're trying to win, attached to a customer. The list view is for scanning and filtering; the pipeline view is for working, stage by stage.",
        ),
        h("two-views", "Two views of the same deals"),
        ul(
          "**Deals** — every opportunity in one list, filtered by stage or owner.",
          "**Pipeline** — the same deals as a board, so you drag one forward as it progresses.",
        ),
        h("forecast", "How the forecast is weighted"),
        p(
          "The forecast doesn't add up your deal values. Each stage carries a win probability, and each deal contributes its value multiplied by that probability — so ten deals at first contact don't read as ten deals about to close.",
        ),
        tip(
          "Create the deal from the customer",
          "Starting from a contact or company attaches the deal to the right record automatically, which is what makes it show up in their history later.",
        ),
        go("/pipeline", "Open the pipeline board", "Work deals stage by stage"),
      ],
    },
    {
      slug: "quote-to-order",
      title: "Turn a quote into a real order",
      summary: "The one thing this app can write back to your shop — and every limit on it.",
      keywords: ["quote", "draft order", "create order", "pending", "pay link", "write", "woocommerce"],
      gates: [
        { kind: "role", min: "manager" },
        { kind: "needs", text: "The store plugin, paired, and store writing switched on" },
      ],
      related: ["install-the-store-plugin", "what-the-app-will-never-do", "invoices-and-pay-links"],
      body: [
        p(
          "You can build a quote here and, if an admin has allowed it, have your shop create it as a real pending order with a pay link you can send. This is the only route by which anything in this app changes your shop.",
        ),
        h("build", "Building the quote"),
        steps(
          { do: "Start an order from the customer you're quoting, so it's attached to the right record." },
          { do: "Add the lines. The app keeps it as a draft here — nothing has reached your shop yet." },
          {
            do: "Ask the shop to price it, where your plugin is new enough.",
            then: "The CRM can't evaluate your coupons or tax rules, so instead of guessing it asks WooCommerce to price the basket using the same maths the real order will use. That question creates nothing.",
          },
          { do: "Create the order.", then: "Your shop makes a native pending order and returns its pay link." },
        ),
        safe(
          "What this exception is, exactly",
          "It does not go through WooCommerce's public API — that stays read-only, with no write requests in the code at all and a check that fails the build if any appear. Instead the app sends one signed command to the plugin running inside your WordPress, which creates the order natively. It is off until an admin turns it on; it is rate-limited; every use is recorded in the audit log; and the prices are your shop's own, because your shop worked them out. The worst case is an unpaid pending order at your own prices, which you can cancel in WooCommerce.",
        ),
        warn(
          "Off is the normal state",
          "Store writing is disabled by default. While it's off, nothing in this app can alter your shop in any way — this feature simply isn't available rather than failing halfway.",
        ),
        h("versions", "It needs a recent plugin"),
        p(
          "Creating an order needs plugin **1.10.0 or later**; a quote carrying a delivery charge needs **1.11.0 or later**; asking the shop to price it needs **1.12.0 or later**. On an older plugin the app refuses rather than sending an order that would silently drop the delivery line and undercharge you.",
        ),
        note(
          "It creates pending, never paid",
          "The order arrives awaiting payment. Nothing here marks an order as paid — that happens in your shop when the customer actually pays, and this app then sees it on the next sync.",
        ),
      ],
    },
    {
      slug: "invoices-and-pay-links",
      title: "Invoices and pay links",
      summary: "Getting paid through Stripe or Super Payments, both optional plugins.",
      keywords: ["invoice", "stripe", "payment", "pay link", "super payments", "billing", "paid"],
      gates: [{ kind: "plugin", id: "stripe" }, { kind: "role", min: "sales" }],
      // No route claim: /invoices is a bare redirect to /deals — the standalone
      // Invoices section was folded in, because every invoice is raised from a
      // deal. Someone standing on /deals wants the deal guide, and pointing the
      // "?" button at a URL that only bounces would be worse than pointing at
      // nothing. Caught by the redirect-stub ratchet rather than by review.
      related: ["quote-to-order", "run-a-deal", "turn-features-on-and-off"],
      body: [
        p(
          "Two separate ways to take money, both switched on per workspace, both attached to a deal rather than floating on their own.",
        ),
        table(
          ["Plugin", "What it gives you"],
          [
            ["**Stripe**", "Proper invoices, issued and tracked to paid"],
            ["**Super Payments**", "A payment link you can send in a message"],
          ],
        ),
        h("which", "Which to use"),
        ul(
          "An invoice when the customer needs a document — for their records, or their accounts department.",
          "A pay link when you just need them to pay now, in a message you're already writing.",
        ),
        note(
          "A shop order carries its own pay link",
          "If the sale is a quote becoming a WooCommerce order, use that order's pay link instead — the payment then lands in your shop where the rest of your revenue lives, rather than beside it. See [turning a quote into an order](/help/sales/quote-to-order).",
        ),
        warn(
          "Payment status arrives, it isn't set",
          "Paid status comes from the payment provider or your shop. Nothing here marks something paid by hand, so what you see is what actually happened.",
        ),
      ],
    },
    {
      slug: "win-back-a-lapsed-account",
      title: "Win back a lapsed account",
      summary: "Customers who've stopped ordering, ranked by how likely they are to return.",
      keywords: ["winback", "lapsed", "churn", "at risk", "reactivate", "dormant", "overdue"],
      gates: [{ kind: "plugin", id: "winback" }, { kind: "role", min: "sales" }],
      routes: ["/winback"],
      related: ["cohorts-and-repeat-rate", "the-nine-plays", "build-a-segment"],
      body: [
        p(
          "Win-back is a worklist, not a report. It's the customers who have stopped ordering, in the order worth calling them — most likely to come back at the top.",
        ),
        h("lapsed", "What counts as lapsed"),
        p(
          "It's measured against that customer's own rhythm rather than a fixed number of days. Someone who orders monthly is late after six weeks; someone who orders twice a year isn't. That's why the list is short and specific instead of being everyone who hasn't bought recently.",
        ),
        h("likelihood", "The likelihood score"),
        p(
          "The 0–100 figure is an estimate of how recoverable the account looks, built from how they bought before — how often, how much, and how long ago they stopped. It's a ranking aid, not a promise, and it's most useful for deciding who to call first.",
        ),
        tip(
          "Call the top of the list, campaign the rest",
          "The highest scores are worth a person's time. Further down, a win-back campaign to the whole group costs you nothing extra — [the plays](/help/strategy/the-nine-plays).",
        ),
        note(
          "An empty list is good news",
          "If nothing's here, nobody has fallen outside their normal buying rhythm.",
        ),
      ],
    },
  ],
};
