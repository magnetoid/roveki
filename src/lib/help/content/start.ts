/**
 * "Start here" — what this app is, how work flows through it, what's on every
 * screen, who can see what, and what to do in your first week.
 *
 * This section absorbs the old /about tour. Two of its articles carry a `live`
 * panel rather than prose, because /about's hand-written plugin list and roles
 * grid had both gone stale — the grid described four roles when there are five.
 * A rendered registry cannot drift.
 */
import { type HelpSection, p, h, ul, steps, note, tip, warn, safe, table, go, embed } from "../types";

export const SECTION_START: HelpSection = {
  id: "start",
  title: "Start here",
  summary: "What this app is for, how work moves through it, and what to do first.",
  icon: "RiFlagLine",
  articles: [
    {
      slug: "what-is-this-app",
      title: "What this CRM is — and what it deliberately isn't",
      summary: "A read-only mirror of your store, turned into a sales and marketing workspace.",
      keywords: ["overview", "what is", "purpose", "read only", "woocommerce", "introduction", "about"],
      // No `routes` entry for /about — that page is now a redirect into this
      // article, and pointing back at it would be a loop.
      related: ["how-work-flows", "what-the-app-will-never-do"],
      body: [
        p(
          "This is a CRM built around one shop. It pulls your orders, customers and products in from WooCommerce, adds everything a shop can't hold — conversations, notes, tasks, deals, campaigns, segments — and works out what your numbers actually mean.",
        ),
        h("read-only", "It reads your store. It does not run it."),
        p(
          "Data flows **in**. The app never edits your products, prices, stock or existing orders, and it cannot: the code that talks to WooCommerce is physically incapable of sending anything but a read request, and that restriction is checked automatically every time the app is built.",
        ),
        safe(
          "There is exactly one exception, and it is off until you turn it on",
          "You can send a quote to the store to become a real pending order with a payment link. That goes through your own plugin on a signed, rate-limited, audited channel — never the shop's public API — and the switch that allows it is **off by default**. Until an admin enables it, nothing in this app can change anything in your shop at all.",
        ),
        h("what-it-adds", "What it adds on top"),
        ul(
          "**Who your customers really are** — guest and account orders merged into one person by email, with their whole history in one place.",
          "**What the numbers mean** — not just \"£4,200 spent\" but whether that's early, healthy or slipping, and when they're due to reorder.",
          "**Somewhere to do the work** — conversations across email, SMS, WhatsApp, Telegram and web chat; notes; tasks; deals; quotes.",
          "**Reaching people properly** — segments, campaigns and automations that check consent at the moment of sending, not when you set them up.",
        ),
        h("not-this", "What it deliberately isn't"),
        ul(
          "**Not a second shop admin.** If you want to change a price or edit stock, do it in WooCommerce. This app will show you the change on the next sync.",
          "**Not a bulk-email platform you point at a bought list.** Everything is anchored to people who are already your customers, and consent is enforced at send time.",
          "**Not a place your data gets locked in.** Everything exports, and the whole store side is rebuilt from your shop on demand.",
        ),
        note(
          "Money is shown two different ways on purpose",
          "Customer spend and the customer-level figures are **ex-VAT**; the store headline figures are **inc-VAT**, matching what your shop reports. That is the single most common source of \"these two screens disagree\" — [what \"revenue\" means](/help/reference/what-revenue-means) explains which is which.",
        ),
        go("/help/start/how-work-flows", "Next: how work flows through the app"),
      ],
    },
    {
      slug: "how-work-flows",
      title: "Find → Work → Close → Keep",
      summary: "The loop the whole app is arranged around, and what the system does behind it.",
      keywords: ["workflow", "process", "how to use", "loop", "daily", "routine"],
      related: ["work-my-day", "the-contact-record"],
      body: [
        p("Almost everything here belongs to one of four stages. If you know which stage you're in, you know which screen you want."),
        h("find", "Find"),
        p(
          "Who deserves attention today. **My Day** answers that for you — overdue tasks, customers due a reorder, valuable accounts going quiet. **Segments** answer it for a whole group. **Lead Finder** answers it for people who aren't customers yet.",
        ),
        h("work", "Work"),
        p(
          "The contact record is where the work happens: their orders, what they buy, when they're due again, every conversation, your notes and tasks. **Conversations** is the same work organised by channel instead of by person.",
        ),
        h("close", "Close"),
        p(
          "**Deals** for anything with stages and a value. **Quotes** for a specific basket — build it, let the store price it, send it as a real order with a payment link.",
        ),
        h("keep", "Keep"),
        p(
          "Reorder reminders, win-back for accounts that have slipped, campaigns and automations for everyone at once. This is the stage most shops skip and where most of the money is.",
        ),
        h("behind", "What the system is doing behind it"),
        p("While you work the loop above, the app is running its own:"),
        embed({ id: "workflow" }),
        tip(
          "Start at My Day",
          "It's the only screen that tells you what to do rather than waiting to be asked. Everything else is best reached from something it shows you.",
        ),
      ],
    },
    {
      slug: "the-app-at-a-glance",
      title: "Every screen, one line each",
      summary: "What each part of the app is for, so you can find the right one quickly.",
      keywords: ["navigation", "menu", "screens", "pages", "where is", "sidebar"],
      related: ["who-sees-what", "find-anything"],
      live: "plugins",
      body: [
        p("Grouped the way the menu is grouped. Anything you can't see is either switched off for this shop or above your access level — [who sees what](/help/start/who-sees-what) explains which."),
        h("crm", "CRM — the people work"),
        table(
          ["Screen", "What it's for"],
          [
            ["My Day", "Your to-do list, written for you each morning"],
            ["Kaisha", "Ask questions about your customers in plain English"],
            ["Calendar & tasks", "Everything with a date on it"],
            ["Conversations", "Email, SMS, WhatsApp, Telegram, web chat and calls in one inbox"],
            ["Contacts", "Every customer, filterable by how they behave"],
            ["Companies", "Customers grouped into the clinics and businesses they belong to"],
            ["Orders", "Every order from the shop, plus your quotes"],
            ["Notes", "Everything anyone has written down"],
            ["Lead Finder", "Find businesses who aren't customers yet"],
            ["Pipeline", "Deals as a board you drag across stages"],
            ["Win-back", "Accounts that have gone quiet, worst first"],
          ],
        ),
        h("marketing", "Marketing — reaching people"),
        table(
          ["Screen", "What it's for"],
          [
            ["Segments & lists", "Groups of customers: rule-based, or hand-picked"],
            ["Campaigns", "One-off sends to a segment"],
            ["Automation", "Sequences that run themselves when something happens"],
            ["Landing pages", "Public pages with a form that creates contacts"],
          ],
        ),
        h("analytics", "Analytics — understanding it"),
        table(
          ["Screen", "What it's for"],
          [
            ["Store Pulse", "The shop's headline numbers"],
            ["Analytics", "The full picture, over any date range"],
            ["AI Insights", "A written read of the period, with the numbers behind it"],
            ["Products", "What sells, what it earns, what it costs you"],
            ["Cohorts", "Whether customers who joined together keep buying"],
            ["Website / Live", "What people do on your site, now and over time"],
          ],
        ),
        h("system", "Settings and admin"),
        ul(
          "**Your own settings** — profile, mailbox, calendar, notifications, appearance. Every user has these.",
          "**Project settings** — connections to other services, sync, costs, data and privacy. Manager and admin.",
          "**Super Admin** — users, roles, plugins, backups, errors, servers. Admin only.",
        ),
        go("/settings", "Open settings"),
        h("whats-on", "What's switched on here"),
        p(
          "Several of the screens above only exist if the matching feature is enabled for this shop. Rather than describe which — a list that goes out of date the moment someone flips a switch — here is the live state:",
        ),
      ],
    },
    {
      slug: "who-sees-what",
      title: "Roles, plugins, and why a screen is missing",
      summary: "The two separate reasons a feature might not be there, and how to tell them apart.",
      keywords: ["roles", "permissions", "access", "missing", "can't see", "hidden", "plugins", "why"],
      routes: ["/admin/roles"],
      related: ["invite-your-team", "turn-features-on-and-off"],
      live: "roles",
      body: [
        p("If a screen isn't in your menu, it's one of two things — and they have different fixes."),
        h("two-reasons", "The two reasons"),
        ul(
          "**Your role.** Access levels stack: a higher level can do everything a lower one can. An admin changes your role in Settings → Users.",
          "**A plugin is switched off.** Whole features can be turned off for the shop — then nobody sees them, whatever their role. An admin turns them on in Super Admin → Plugins.",
        ),
        note(
          "In these guides, nothing is hidden from you",
          "Every article is readable by everyone, with a badge at the top saying what it needs. You can read about a feature you can't currently use — that's deliberate, so you know what to ask for.",
        ),
        h("crm-role", "One role that surprises people"),
        warn(
          "The CRM role cannot see store data at all",
          "It sits at the same level as Sales and can do all the customer work — contacts, companies, conversations, deals, segments — but it is deliberately blind to orders, revenue, products and analytics. If someone reports that Orders \"disappeared\", check their role before anything else.",
        ),
        h("sections", "Admins can narrow it further"),
        p(
          "In Super Admin → Roles, an admin can switch whole menu groups off for a role. This can only take access away, never grant it beyond the role's level — so it's safe to experiment with. An admin can never hide Super Admin from themselves, for the obvious reason.",
        ),
        go("/admin/roles", "Roles & access", "Admin only"),
        // The list of levels itself is a live panel appended after this body —
        // written out, it would be one more thing to forget when a role is added,
        // which is precisely how the page this replaces came to describe four.
        h("the-levels", "The access levels, as this app is configured"),
      ],
    },
    {
      slug: "your-first-week",
      title: "Your first week, day by day",
      summary: "A sensible order to do things in, if the app is new to you.",
      keywords: ["getting started", "first", "new", "onboarding", "setup", "begin", "start"],
      related: ["connect-your-store", "work-my-day"],
      body: [
        p("You don't need to set everything up before the app is useful. This is the order that gets you value soonest."),
        h("day-one", "Day one — connect the shop"),
        steps(
          { do: "Connect WooCommerce with **read-only** API keys.", at: "/settings/connectors", then: "Orders and customers start arriving." },
          { do: "Run a full sync and rebuild.", at: "/settings/data", then: "Give it time — the first import is the big one." },
          { do: "Look at **Store Pulse** and check the totals match your shop.", at: "/" },
        ),
        h("day-two", "Day two — look at your customers"),
        steps(
          { do: "Open **Contacts** and sort by spend.", at: "/contacts" },
          { do: "Open your best customer and read their record top to bottom.", then: "This is the screen you'll live in." },
          { do: "Check **Companies** — clinics with several buyers should be grouped.", at: "/companies" },
        ),
        h("day-three", "Day three — start the daily habit"),
        steps(
          { do: "Open **My Day** and work whatever it lists.", at: "/dashboard" },
          { do: "Add a note or a task on a contact so it appears tomorrow." },
          { do: "Import your product costs so you see margin, not just revenue.", at: "/settings/costs" },
        ),
        h("rest-of-week", "The rest of the week"),
        ul(
          "**Connect a channel** so replies land in Conversations instead of a personal inbox.",
          "**Invite your team** and set their roles.",
          "**Build one segment** — \"due a reorder\" is the one that pays for itself fastest.",
          "**Send one campaign** to that segment. Test it on yourself first.",
        ),
        tip(
          "Don't automate in week one",
          "Automations are the highest-leverage thing here and the easiest to get wrong. Send a few things by hand first so you know what good looks like — then automate that.",
        ),
      ],
    },
  ],
};
