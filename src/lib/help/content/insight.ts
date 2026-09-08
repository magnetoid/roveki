/**
 * Insight — the reporting surfaces, and what their numbers actually mean.
 *
 * Every article here has to be careful about one thing: this app reports revenue
 * two different ways on purpose, and the difference is the single most-reported
 * confusion in it. Store-level figures are inc-VAT so they reconcile with
 * WooCommerce; customer-level figures are ex-VAT so spend comparisons aren't
 * distorted by tax. Anywhere a number is quoted, say which one it is and link
 * reference/what-revenue-means.
 */
import { type HelpSection, p, h, ul, steps, note, tip, warn, table, go } from "../types";

export const SECTION_INSIGHT: HelpSection = {
  id: "insight",
  title: "Figures and insight",
  summary: "Store Pulse, analytics, cohorts and AI — and what each number is counting.",
  icon: "RiBarChartLine",
  articles: [
    {
      slug: "store-pulse",
      title: "Store Pulse — the home screen",
      summary: "Revenue, orders and mix for a period you choose, straight from your shop.",
      keywords: ["pulse", "home", "overview", "revenue", "kpi", "dashboard", "trend", "store"],
      gates: [{ kind: "commerce" }],
      related: ["what-revenue-means", "analytics", "sync-and-recompute"],
      body: [
        p(
          "Store Pulse is what you land on. It answers one question — how is the shop doing right now — using your real WooCommerce orders rather than anything estimated.",
        ),
        h("period", "Everything obeys the period"),
        p(
          "The date range at the top controls the whole page. It defaults to the last 90 days, so a figure that looks wrong is very often a figure for a different window than the one you had in mind. Change it once and every KPI, chart and mix below follows.",
        ),
        h("what-is-here", "What's on it"),
        ul(
          "**Revenue and orders** over time, at a grain that adapts to the range you picked.",
          "**New versus returning customers** — the clearest early signal of whether growth is coming from acquisition or from loyalty.",
          "**Order status mix** — how much of that revenue is actually completed rather than pending or cancelled.",
          "**Sales channel mix** — where the orders came from.",
          "**Recent activity** — the latest things that happened, so the page is also a check that data is still flowing.",
        ),
        warn(
          "This revenue is inc-VAT. Customer spend elsewhere is not.",
          "Store Pulse deliberately reports gross order value — including VAT and shipping — because that is the number your shop reports, and the two have to reconcile. Customer-level figures like lifetime spend and average order value are ex-VAT instead, so comparing a customer's spend to a Pulse total will never tie out. This is by design, not a bug: [what the revenue figures mean](/help/reference/what-revenue-means).",
        ),
        note(
          "A quiet Pulse might mean a stalled sync",
          "If today looks empty, check when data last arrived before concluding trade has stopped — [how data arrives](/help/setup/sync-and-recompute).",
        ),
        go("/analytics", "Go deeper in Analytics", "Cohorts, cadence, products and cross-sell"),
      ],
    },
    {
      slug: "analytics",
      title: "Analytics",
      summary: "The deeper cuts — retention, cadence, order value, products and cross-sell.",
      keywords: ["analytics", "reports", "charts", "retention", "cadence", "aov", "cross-sell", "brands"],
      gates: [{ kind: "commerce" }, { kind: "role", min: "manager" }],
      routes: ["/analytics"],
      related: ["store-pulse", "cohorts-and-repeat-rate", "products-and-margin"],
      body: [
        p(
          "Where Store Pulse says how trade is going, Analytics says why. It's a set of cuts through the same order history, each answering a different question about behaviour rather than totals.",
        ),
        h("cuts", "The cuts"),
        ul(
          "**Retention cohorts** — do people who first bought in March still buy?",
          "**Purchase cadence** — how many days pass between orders, so you know when a customer is genuinely late rather than merely quiet.",
          "**Order value distribution** — whether your average is a real middle or an average of two very different groups.",
          "**Top products and brands** — what actually sells, by revenue rather than by unit count.",
          "**Cross-sell opportunities** — what people who bought one thing also bought.",
          "**CRM-assisted sales** — revenue on orders where someone here did something first.",
          "**Top customers** — ranked by lifetime spend.",
        ),
        h("date-range", "The date range re-derives everything"),
        p(
          "Changing the range doesn't filter a cached result — it recomputes the cuts over that window. That means a narrow window can legitimately show a very different top-products list from a wide one, because you're asking a different question.",
        ),
        tip(
          "Ask for the reading, not just the chart",
          "Several charts have an explain action that has the AI read that specific chart and say what it thinks is happening. It's given the actual series, not a description of it.",
        ),
        go("/cohorts", "Cohorts in full", "Repeat-order rates at 30 / 60 / 90 / 180 days"),
      ],
    },
    {
      slug: "products-and-margin",
      title: "Products, categories and margin",
      summary: "What sells, how often it's rebought — and why margin needs cost data first.",
      keywords: ["products", "margin", "profit", "cost", "categories", "cadence", "reorder", "brands"],
      gates: [{ kind: "commerce" }],
      routes: ["/products"],
      related: ["import-and-export", "analytics", "what-revenue-means"],
      body: [
        p(
          "The Products screen is about rhythm as much as ranking: not just what sells, but how long customers typically leave before buying it again.",
        ),
        h("cadence", "Cadence is the useful part"),
        p(
          "A product with a 60-day cadence tells you when a buyer of it is overdue. That's a far more actionable fact than its revenue rank, because it turns into a reason to contact someone on a particular day.",
        ),
        h("margin", "Margin needs cost data"),
        p(
          "Your shop knows what things sold for. It does not know what they cost you, so this app cannot infer margin — it has to be told. Until you import costs, margin and profit figures are absent rather than estimated.",
        ),
        steps(
          { do: "Import a cost per product, by CSV.", at: "/settings/import" },
          { do: "Recompute so the figures pick the costs up.", at: "/settings/data" },
          { do: "Margin columns and profit figures start appearing where revenue already does." },
        ),
        note(
          "Absent, not zero",
          "A missing cost shows as no margin rather than as 100% margin. That's deliberate — a confident wrong profit figure is worse than an obviously missing one.",
        ),
      ],
    },
    {
      slug: "cohorts-and-repeat-rate",
      title: "Cohorts and repeat rate",
      summary: "Whether each month's new customers came back — the honest test of retention.",
      keywords: ["cohorts", "retention", "repeat", "loyalty", "returning", "churn", "30 60 90"],
      gates: [{ kind: "commerce" }, { kind: "role", min: "manager" }],
      routes: ["/cohorts"],
      related: ["analytics", "win-back-a-lapsed-account", "what-revenue-means"],
      body: [
        p(
          "A cohort is everyone who first bought in the same month. Following each one forward answers the question a revenue chart can't: are you keeping people, or replacing them?",
        ),
        h("reading", "Reading the grid"),
        p(
          "Each row is a starting month. Each column is how many of that month's new customers had ordered again within 30, 60, 90 and 180 days. Read across a row to see one group mature; read down a column to compare groups at the same age — which is the only fair comparison, since a recent cohort simply hasn't had time yet.",
        ),
        warn(
          "The newest rows are not bad, they're young",
          "A cohort from last month cannot have a 180-day figure. Judging it against a year-old cohort's mature number is the commonest misreading of this screen.",
        ),
        h("what-to-do", "What to do with it"),
        ul(
          "A repeat rate that falls month over month is a product or onboarding problem, not a marketing one.",
          "A cohort that repeats late rather than never is a timing problem — compare it against that product's cadence.",
          "Customers who never came back are the population Win-back is built for.",
        ),
        note("Cohort revenue is ex-VAT", "Lifetime to date, per customer — so it lines up with customer spend, not with Store Pulse."),
      ],
    },
    {
      slug: "website-and-live",
      title: "Who's on your site right now",
      summary: "Live visitors matched to their contact record, if tracking is installed.",
      keywords: ["live", "visitors", "tracking", "website", "on-site", "real-time", "sessions"],
      gates: [{ kind: "plugin", id: "tracking" }],
      routes: ["/live"],
      related: ["install-the-store-plugin", "popups-and-web-push", "the-contact-record"],
      body: [
        p(
          "With on-site tracking installed, Live shows who is on your store at this moment and what they're looking at. Where a visitor can be identified, they're matched to their CRM contact — so it's a browsing customer, not an anonymous session.",
        ),
        h("requires", "What it needs"),
        ul(
          "The **Tracking & popups** plugin switched on.",
          "The store plugin installed, since that's what puts the tracking script on your site — [install and pair it](/help/setup/install-the-store-plugin).",
        ),
        h("identified", "Identified versus anonymous"),
        p(
          "A visitor becomes identified once something ties the browser to a person — following a link from an email you sent, or logging in on your shop. Until then they're counted but anonymous. Most traffic stays anonymous, and that's normal.",
        ),
        note(
          "It's a live view, not a report",
          "This screen answers \"right now\". For what happened over a period, use Analytics — Live keeps no history you can go back through.",
        ),
      ],
    },
    {
      slug: "ai-insights-and-kaisha",
      title: "AI Insights, and asking Kaisha",
      summary: "What the AI is allowed to do — read your figures and explain them, never invent them.",
      keywords: ["ai", "kaisha", "insights", "copilot", "assistant", "summary", "advice", "chat"],
      gates: [{ kind: "commerce" }, { kind: "needs", text: "An AI key configured" }],
      routes: ["/insights"],
      related: ["what-revenue-means", "what-the-app-will-never-do", "connect-an-ai-client-mcp"],
      body: [
        p(
          "There are two AI surfaces. **AI Insights** is a page: your store's figures with a written reading of them. **Kaisha** is a conversation: you ask, she looks things up and answers.",
        ),
        h("computed-first", "The numbers are computed, then narrated"),
        p(
          "This is the rule the whole AI side is built on. Figures are calculated by the app from your data first; the model is handed those figures and asked to explain them. It is never asked to produce a number. So the AI can be wrong about *why* something happened — it cannot be wrong about *what* the revenue was.",
        ),
        h("what-kaisha-can-do", "What Kaisha can do"),
        ul(
          "Look up customers, orders, segments and figures you already have access to.",
          "Read the guides and answer questions about how the app works, citing the guide she used.",
          "Draft things — a message, a summary — for you to approve.",
        ),
        warn(
          "She asks before she acts",
          "Anything that changes data or sends a message is proposed for your approval rather than done. A draft she wrote is still a draft until you send it.",
        ),
        h("gated", "Who can use it"),
        p(
          "Both surfaces sit behind the commerce permission, because their tools read store figures. The CRM role — which can do all the customer-facing work but deliberately can't see store analytics — therefore can't use them. Search and the guides are open to everyone: [why a screen is missing](/help/start/who-sees-what).",
        ),
        note(
          "No key, no feature",
          "Without an AI key configured the AI surfaces are hidden rather than broken. Nothing about your data is sent anywhere until a key exists.",
        ),
        table(
          ["Surface", "What it is", "Where"],
          [
            ["AI Insights", "A written reading of your store's figures", "Insights"],
            ["Kaisha", "A conversation that can look things up and draft", "The chat button, anywhere"],
            ["Explain this chart", "A reading of one specific chart", "Analytics"],
          ],
        ),
      ],
    },
  ],
};
