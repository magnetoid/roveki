/**
 * "Reference" — the cross-cutting truths that belong to no single screen.
 *
 * The most valuable section in the guides, because everything here is something
 * a user cannot work out by clicking around, and several are things that look
 * like bugs until explained. `what-revenue-means` in particular exists because
 * two screens legitimately report different totals for the same period.
 */
import { type HelpSection, p, h, ul, note, tip, warn, safe, table, defs, go, embed } from "../types";

export const SECTION_REFERENCE: HelpSection = {
  id: "reference",
  title: "Reference",
  summary: "What the numbers mean, how customers are identified, and the things that surprise people.",
  icon: "RiBookmarkLine",
  articles: [
    {
      slug: "glossary",
      title: "Glossary — every metric, plainly",
      summary: "Plain-language definitions of every number the app shows.",
      keywords: ["glossary", "definitions", "metrics", "meaning", "what does", "terms", "jargon"],
      related: ["what-revenue-means", "the-contact-record"],
      body: [
        p("The same definitions you get by hovering a column heading anywhere in the app, gathered in one place."),
        h("customers", "Customers"),
        embed({ id: "glossary", group: "customers" }),
        h("products", "Products"),
        embed({ id: "glossary", group: "products" }),
        h("cohorts", "Cohorts"),
        embed({ id: "glossary", group: "cohorts" }),
        h("headline", "Headline figures"),
        embed({ id: "glossary", group: "headline" }),
        h("why", "Why these matter"),
        p("Definitions tell you what a number is. These explain what to do about it:"),
        embed({ id: "concepts" }),
      ],
    },
    {
      slug: "what-revenue-means",
      title: "“Revenue” means two different things",
      summary: "Why the customer figures and the store figures don't add up to the same total — and which to use.",
      keywords: ["vat", "revenue", "ex-vat", "inc-vat", "tax", "totals", "don't match", "disagree", "wrong"],
      related: ["glossary", "store-pulse", "products-and-margin"],
      body: [
        warn(
          "This is the most common “the app is broken” report, and it isn't a bug",
          "Store Pulse says one number. Add up your customers' spend and you get a smaller one. Both are correct — they are measuring on different bases.",
        ),
        h("the-two-bases", "The two bases"),
        table(
          ["Where you see it", "Basis", "Includes"],
          [
            ["Store Pulse, AI Insights, campaign revenue", "**inc-VAT**", "The order total your shop charged, including tax and delivery"],
            ["Customer spend, AOV, RFM, product revenue", "**ex-VAT**", "The sum of line-item totals before tax — no delivery, no tax"],
          ],
        ),
        h("why", "Why they differ deliberately"),
        ul(
          "**Store figures should match your shop.** If Store Pulse disagreed with WooCommerce you'd never trust it, so it reports what the shop reports: the real amount taken.",
          "**Customer figures should compare customers fairly.** VAT and delivery vary by where someone is and what they ordered, so leaving them in would rank customers partly by their postcode.",
        ),
        h("refunds", "Refunds follow the same logic"),
        p(
          "A refund is converted to the ex-VAT basis before being taken off a customer's spend. Subtracting an inc-VAT refund from ex-VAT spend would over-penalise every refund by the tax rate, which quietly pushes refund-heavy customers into worse grades than they deserve.",
        ),
        h("which-orders", "Which orders count at all"),
        p(
          "Only **completed** and **processing** orders count as revenue or as behaviour. Pending, cancelled, failed and refunded orders are visible in Orders but are not treated as sales.",
        ),
        note(
          "The rule of thumb",
          "Comparing yourself to your shop, or to last year? Use the **store** figures. Comparing customers, products or segments to each other? Use the **customer** figures. Never add one to the other.",
        ),
      ],
    },
    {
      slug: "how-customers-are-identified",
      title: "How customers are identified, merged and un-merged",
      summary: "Email is the identity. What that means for guests, duplicates and merges.",
      keywords: ["identity", "email", "merge", "duplicate", "customer key", "guest", "unmerge", "alias"],
      routes: ["/contacts/duplicates"],
      related: ["merge-duplicates", "companies-and-accounts"],
      body: [
        p("Everything about a customer hangs off one thing: their email address, tidied up to a standard form."),
        h("email-is-identity", "Email is the identity"),
        ul(
          "A guest checkout and a logged-in order with the same address are **the same customer**, automatically.",
          "The same person using two addresses is **two customers** until you merge them.",
          "An order with no email at all is kept and shown, but can't belong to anyone.",
        ),
        h("merging", "Merging survives everything"),
        p(
          "When you merge two contacts, the app records the link permanently. It has to: your shop is the source of truth and knows nothing about your merge, so it will keep re-importing the duplicate's orders forever. Every rebuild re-attributes them to the survivor.",
        ),
        warn(
          "Un-merging is only partly reversible",
          "Splitting them again separates the figures cleanly. But anything you *moved* onto the survivor while they were merged — notes, tasks, conversations — stays with the survivor. That part is one-way, so merge when you're confident rather than to see what happens.",
        ),
        h("companies", "Companies work differently"),
        p(
          "A company isn't a record — it's the company name written on contacts. So “merging” two companies really means renaming one to match the other. Legal suffixes (Ltd, Limited, LLP, plc) are ignored when grouping, so “Skin Clinic” and “Skin Clinic Ltd” are already treated as one.",
        ),
        go("/contacts/duplicates", "Find duplicates", "Manager and above"),
      ],
    },
    {
      slug: "consent-and-contact-rules",
      title: "Consent, unsubscribes and do-not-contact",
      summary: "The two different opt-outs, and when the app checks them.",
      keywords: ["consent", "unsubscribe", "gdpr", "opt out", "do not contact", "stop", "pecr", "marketing"],
      related: ["sending-safely", "gdpr-and-data-requests"],
      body: [
        p("There are two separate ways someone can stop hearing from you, and confusing them is how shops get complaints."),
        h("two-opt-outs", "The two opt-outs"),
        defs(
          {
            term: "Do not contact",
            text: "A global stop. Nothing goes out on any channel — no email, no SMS, no WhatsApp, no calls. Use it when someone asks not to be contacted at all.",
          },
          {
            term: "Unsubscribed: email",
            text: "Email only. They still receive SMS and calls. Someone tired of your newsletter usually still wants the message about their delivery — collapsing these two into one would either over-contact or silence them entirely.",
          },
        ),
        h("when-checked", "Consent is checked when you send, not when you plan"),
        p(
          "A campaign's audience estimate is a snapshot. The real check happens **per person, at the moment of sending**. Someone who qualifies when you schedule and unsubscribes before it goes out is skipped — so the number sent is often slightly lower than the number estimated, and that's the system working.",
        ),
        h("stop", "Inbound STOP messages"),
        note(
          "An ambiguous STOP is deliberately ignored",
          "To act on a STOP text, the app has to be sure whose number it is. If two contacts share the same last nine digits, **nobody** is opted out and it's left for a human. Silently opting the wrong person out of every channel is worse than missing one — and the message is still in Conversations for you to action.",
        ),
        h("unsubscribe-links", "Unsubscribe links"),
        p(
          "An unsubscribe link never acts on being merely fetched — only on a real click-through. Mail scanners and link-preview bots follow every link in an email; acting on that would unsubscribe people who never touched it.",
        ),
        h("omnisend", "If you use Omnisend"),
        p(
          "Unsubscribes there are pulled in nightly, and re-checked for an individual at send time if the value the app holds is more than a few hours old. Your own send is never based on a stale opt-out.",
        ),
      ],
    },
    {
      slug: "what-the-app-will-never-do",
      title: "What this app will never do to your store",
      summary: "The guarantees you have, and the one carefully-fenced exception.",
      keywords: ["safety", "read only", "guarantees", "risk", "security", "write", "damage", "trust"],
      related: ["what-is-this-app", "install-the-store-plugin"],
      body: [
        p("Worth knowing precisely, because it decides how nervous you need to be about anything here."),
        h("never", "Never, by construction"),
        safe(
          "It cannot change your shop",
          "The code that talks to WooCommerce can only ever read. Write requests aren't disabled — they are absent, and an automated check fails the build if anyone adds one. No product, price, stock level or existing order can be altered from here.",
        ),
        safe(
          "It cannot change anyone's consent in Omnisend",
          "When the app pushes tags or lists, subscription status is not part of what it sends, and cannot be. That is enforced by the same kind of automated check.",
        ),
        safe(
          "It cannot invent revenue",
          "Every figure is computed from orders your shop actually has. Nothing here can create an order out of nothing.",
        ),
        h("exception", "The one exception, and its fences"),
        p("You can turn a quote into a real pending order in your shop with a payment link. Every fence around it:"),
        ul(
          "**Off by default.** The switch is admin-only, and until it's on nothing here can touch the store at all.",
          "**Not through the shop's public API.** It goes to your own plugin on a signed channel, and the plugin creates the order natively inside WordPress.",
          "**No prices are sent.** Only product ids and quantities. Your shop works out what it costs — so a tampered request cannot change what anyone is charged.",
          "**Rate-limited and audited.** Every attempt is recorded against the user who made it.",
          "**Pending, never paid.** The worst possible outcome of a forged request is an unpaid order for real products at your real prices.",
        ),
        h("your-data", "Your data"),
        ul(
          "Backups are encrypted, and API keys are **never** included in one.",
          "Every export of personal data is recorded against whoever ran it.",
          "Deleting someone under GDPR removes them across every table that holds their details, not just the obvious ones.",
        ),
      ],
    },
    {
      slug: "surprises",
      title: "Things that surprise people",
      summary: "Deliberate behaviour that looks wrong the first time you meet it.",
      keywords: ["surprising", "gotcha", "weird", "unexpected", "bug", "why does", "confusing"],
      related: ["what-revenue-means", "when-something-doesnt-work"],
      body: [
        p("Each of these is a decision, not a defect. They're gathered here because every one of them has been reported as a bug at some point."),
        h("numbers", "Numbers"),
        ul(
          "**Two screens can report different revenue for the same period** and both be right — see [what “revenue” means](/help/reference/what-revenue-means).",
          "**Cohorts and the RFM grid ignore your date range.** They're lifetime views by definition; restricting them to a window would make them meaningless rather than filtered.",
          "**Timing uses the median, not the average.** One customer who ordered twice in a week can't drag everyone's predicted date forward. Where the app has too few orders to be confident, it says so.",
          "**Reorder reminders fire early on purpose** — at about 80% of a customer's usual gap, so you reach them while they still have some left.",
          "**A renamed product doesn't split its history.** Products are tracked by their id, not their name.",
        ),
        h("sending", "Sending"),
        ul(
          "**Fewer people receive a campaign than the estimate showed.** Consent is re-checked at send time; the difference is people who opted out in between.",
          "**Only clicks count towards attribution.** Opens are unreliable now that mail apps pre-fetch images, and counting them would flatter every campaign.",
          "**A scheduled campaign can't be edited.** Cancel and duplicate it.",
          "**A test send goes to you**, even for an SMS campaign.",
        ),
        h("access", "Access"),
        ul(
          "**The CRM role genuinely cannot see orders or revenue.** It's not a bug in their permissions; it's the point of that role.",
          "**A role change takes effect immediately**, not at the next login — including on sessions already open.",
          "**Personal mailboxes are invisible to everyone**, admins included. The shared inbox is visible to all.",
        ),
        h("data", "Data"),
        ul(
          "**Your shop keeps re-importing a duplicate you merged.** Expected — the shop doesn't know about your merge, and the app re-applies it every rebuild.",
          "**The store plugin's “Test connection” doesn't call your site.** The app can't reach into WordPress; a healthy result means the plugin checked in recently.",
          "**Lead Finder never re-runs a search you've already done.** Results are cached and shared, so re-opening one costs nothing and doesn't bill you again.",
        ),
      ],
    },
    {
      slug: "when-something-doesnt-work",
      title: "When something doesn't work",
      summary: "The handful of checks that explain most problems.",
      keywords: ["troubleshooting", "broken", "help", "not working", "missing", "error", "problem", "fix"],
      related: ["surprises", "sync-and-recompute"],
      body: [
        h("missing", "A screen or button is missing"),
        p("Check in this order — it's almost always the first one."),
        ul(
          "**Your role.** [Who sees what](/help/start/who-sees-what) lists what each level can reach.",
          "**A plugin is off for the whole shop.** An admin can check in Super Admin → Plugins.",
          "**The feature needs a connection you haven't made.** Calls need Twilio, invoices need Stripe, and so on.",
        ),
        h("numbers-wrong", "The numbers look wrong"),
        ul(
          "**Do two screens disagree?** Almost always the VAT basis — [read this first](/help/reference/what-revenue-means).",
          "**Is the data stale?** Settings → Data shows when the last sync ran and lets you start one.",
          "**Is a rebuild in progress?** Some figures read live rather than cached while one runs, so they can move as it finishes.",
          "**Is a customer's total short?** They may be merged, or have a second email that hasn't been merged yet.",
        ),
        h("not-sending", "A message didn't send"),
        ul(
          "**Consent.** The most common reason, and it's checked at send time.",
          "**Simulation mode.** If there's an amber chip in the top bar, everything outbound is being blocked deliberately.",
          "**Approvals.** Automated messages queue for review until auto-send is switched on for that flow.",
          "**The channel isn't connected.** Settings → Connectors shows a status light for each.",
        ),
        h("reporting", "Reporting a real problem"),
        p(
          "Use **Send feedback** in the menu under your avatar — it captures the screen you're on. If you saw an error with a reference code, include it; that ties your report to exactly what happened on the server.",
        ),
        tip("Errors are recorded", "Admins can see the full detail in Super Admin → Errors, matched by that reference."),
      ],
    },
    {
      slug: "offline-and-mobile",
      title: "On a phone, and when you're offline",
      summary: "What works away from a desk, and what happens when the connection drops.",
      keywords: ["mobile", "phone", "offline", "ipad", "tablet", "app", "install", "pwa"],
      related: ["work-my-day", "handle-a-conversation"],
      body: [
        h("install", "Install it like an app"),
        p(
          "This runs in a browser but installs to your home screen on phones and tablets, opening full-screen without browser chrome. On iPhone and iPad use Share → Add to Home Screen; on Android your browser will offer to install it.",
        ),
        h("mobile", "What's good on a phone"),
        ul(
          "**My Day**, Conversations and a contact's record are all built to work at phone width.",
          "**Notes and tasks** — the fastest way to capture something between appointments.",
          "**Search** reaches anything without navigating.",
        ),
        p("The builders — campaign designer, automation canvas, landing pages — want a real screen. They'll open on a tablet but you won't enjoy it."),
        h("offline", "When the connection drops"),
        p(
          "You'll get an offline screen rather than a browser error. The app doesn't queue work written offline: anything unsent stays unsent, and nothing is silently lost or silently delivered later. Reconnect and it works again.",
        ),
        h("notifications", "Notifications"),
        p(
          "You can opt in to push notifications per device, so a phone can alert you while your desktop doesn't. There's a bell in the app either way — push just means you don't have to be looking at it.",
        ),
        go("/settings/notifications", "Notification settings"),
      ],
    },
  ],
};
