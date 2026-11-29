/**
 * "Everyday work" — the screens people actually live in.
 *
 * Written around what someone does, not what the screen contains. The contact
 * record has twenty-five panels; listing them would be useless, so this explains
 * the handful that change what you do next and skips the rest.
 */
import { type HelpSection, p, h, ul, steps, note, tip, warn, table, go } from "../types";

export const SECTION_EVERYDAY: HelpSection = {
  id: "everyday",
  title: "Everyday work",
  summary: "The screens you'll live in: My Day, contacts, conversations and orders.",
  icon: "RiSunLine",
  articles: [
    {
      slug: "work-my-day",
      title: "Work My Day",
      summary: "The one screen that tells you what to do instead of waiting to be asked.",
      keywords: ["my day", "dashboard", "today", "tasks", "morning", "routine", "start"],
      routes: ["/dashboard"],
      related: ["tasks-and-calendar", "the-contact-record"],
      body: [
        p("Start here every morning. It assembles the things that need you today, so you don't have to go looking."),
        h("what-it-shows", "What it puts in front of you"),
        ul(
          "**Overdue and today's tasks** — yours, oldest first.",
          "**Customers due a reorder** — worked out from each customer's own buying rhythm, not a fixed interval.",
          "**Valuable accounts going quiet** — the ones worth a call before they lapse.",
          "**Unassigned high-value customers** — nobody owns them, and they're worth owning.",
          "**Recent orders, notes and new customers** — enough context to know what's happened since yesterday.",
        ),
        h("how", "How to work it"),
        steps(
          { do: "Clear overdue tasks first — they're overdue for a reason." },
          { do: "Work the reorder list. These are the warmest conversations you'll have all day." },
          { do: "Pick one at-risk account and actually phone them.", then: "An email to a lapsing £3,000 account is a way of not dealing with it." },
          { do: "Leave a note or a task on anything unfinished.", then: "That's what puts it back in front of you tomorrow." },
        ),
        tip(
          "The reorder nudges fire early on purpose",
          "At roughly 80% of a customer's usual gap between orders — so you reach them while they still have stock, not after they've run out and bought elsewhere.",
        ),
        go("/dashboard", "Open My Day"),
      ],
    },
    {
      slug: "the-contact-record",
      title: "The contact record",
      summary: "Everything known about one customer, and which parts change what you do.",
      keywords: ["contact", "customer", "360", "record", "profile", "history", "detail"],
      routes: ["/contacts"],
      related: ["work-my-day", "merge-duplicates", "companies-and-accounts"],
      body: [
        p(
          "The screen you'll spend most of your time in. It's long, and most of it is reference — these are the parts that should change what you do next.",
        ),
        h("the-money", "What they're worth"),
        p(
          "Spend, order count and average order value are **ex-VAT**, so customers compare fairly against each other regardless of where they are or what they bought. This is a different basis from Store Pulse — see [what \"revenue\" means](/help/reference/what-revenue-means).",
        ),
        h("the-grades", "How they're doing"),
        table(
          ["Grade", "What it tells you"],
          [
            ["**Lifecycle**", "How long since they last bought — New, Active, At-Risk, Lapsed, Churned"],
            ["**RFM segment**", "Their standing on recency, frequency and spend combined — Champions, At Risk, and so on"],
            ["**Frequency band**", "One-time, occasional, regular, or frequent/VIP"],
            ["**Reorder status**", "Whether they're due, based on their own rhythm rather than a fixed rule"],
          ],
        ),
        h("the-timing", "When to contact them"),
        p(
          "The predicted next order is their last order plus their **median** gap between orders — a median, not an average, so one unusual fortnight doesn't drag the estimate. Where there aren't enough orders to be confident, the app says so rather than guessing.",
        ),
        note(
          "A one-time buyer has no predicted date",
          "There's no interval to measure yet. That's a blank, not a bug — and it's why the second purchase matters so much.",
        ),
        h("the-history", "What they buy"),
        ul(
          "**Order history**, including refunds.",
          "**Products** they buy and how often — the basis of any cross-sell conversation.",
          "**Everything you've said to each other**, across every channel.",
          "**Notes and tasks**, including private ones only you can see.",
        ),
        h("banners", "Two banners worth reading"),
        ul(
          "**Merged identities** — this record absorbed another. Their orders are counted here.",
          "**Possible duplicate** — someone else looks like the same person. Worth checking; see [merging duplicates](/help/everyday/merge-duplicates).",
        ),
      ],
    },
    {
      slug: "companies-and-accounts",
      title: "Companies and whole accounts",
      summary: "Several buyers at one clinic, seen as one account.",
      keywords: ["company", "clinic", "account", "business", "b2b", "group", "organisation"],
      gates: [{ kind: "plugin", id: "companies" }],
      routes: ["/companies"],
      related: ["the-contact-record", "how-customers-are-identified"],
      body: [
        p(
          "In B2B the customer is usually the clinic, not the person who happened to place the order. Companies groups your contacts by the business name on their orders, so you see the account rather than fragments of it.",
        ),
        h("what-you-get", "What that gives you"),
        ul(
          "**Total spend across everyone there** — often several times what any one buyer shows.",
          "**Who buys**, and who has gone quiet.",
          "**Order history for the whole account.**",
          "**Shared context** — a note about the clinic is about the clinic.",
        ),
        h("grouping", "How grouping works"),
        p(
          "A company isn't a separate record — it's the company name written on contacts. Legal suffixes are ignored when grouping, so \"Skin Clinic\" and \"Skin Clinic Ltd\" are already treated as one account.",
        ),
        warn(
          "Tidying a company name is a rename, not a merge",
          "Because the company is the name, combining two spellings means renaming one to match the other. It applies to every contact carrying it. There's no undo beyond renaming back, so check the member list first.",
        ),
        go("/companies", "Open Companies"),
      ],
    },
    {
      slug: "handle-a-conversation",
      title: "Handle an inbound conversation",
      summary: "Every channel in one inbox, with consent checked when you send.",
      keywords: ["inbox", "conversations", "email", "sms", "whatsapp", "telegram", "chat", "reply", "message"],
      routes: ["/inbox"],
      related: ["consent-and-contact-rules", "make-a-call"],
      body: [
        p(
          "Email, SMS, WhatsApp, Telegram, web chat and calls arrive in one place, attached to the customer they came from wherever the app can work that out.",
        ),
        h("working", "Working the inbox"),
        steps(
          { do: "Filter by channel if you're doing one kind of work at a time.", at: "/inbox" },
          { do: "Open a thread — the customer's history sits alongside it, so you're not replying blind." },
          { do: "Reply in the same channel, or start a different one." },
          { do: "Use **Draft with AI** for a first pass if it helps.", then: "It writes in your brand voice from the real thread. You edit and send — nothing goes out unread." },
        ),
        h("consent", "Consent is checked as you send"),
        p(
          "Not when the conversation started. Someone who opted out since their last message is blocked at the moment you press send, and the app tells you why. See [consent and contact rules](/help/reference/consent-and-contact-rules).",
        ),
        h("mailboxes", "Personal vs shared"),
        note(
          "Your personal mailbox is genuinely private",
          "If you connect your own email, those threads are visible to you and **nobody else — not even an admin**. The shared company inbox is visible to everyone who can use the inbox. Two different things in one screen.",
        ),
        h("unknown", "Messages from people you don't know"),
        p(
          "A message from an address or number with no matching customer still arrives and is still answerable. If it turns out to be an existing customer under a different address, merge them and the history joins up.",
        ),
        go("/inbox", "Open Conversations"),
      ],
    },
    {
      slug: "make-a-call",
      title: "Make and record a call",
      summary: "Calling from the app, and what happens to the recording.",
      keywords: ["call", "phone", "twilio", "voice", "recording", "transcript", "dial"],
      gates: [{ kind: "plugin", id: "calls" }, { kind: "needs", text: "Twilio connected" }],
      related: ["handle-a-conversation", "consent-and-contact-rules"],
      body: [
        p("Calls placed from the app are logged against the customer like any other conversation."),
        h("how", "How a call works"),
        steps(
          { do: "Press call on a contact." },
          { do: "**Your phone rings first.** Answer it.", then: "The app then connects the customer, so you're never the one keeping them waiting." },
          { do: "The customer hears a recording notice before being connected." },
          { do: "Afterwards the recording is transcribed and attached to the customer, with each speaker labelled." },
        ),
        warn(
          "The recording announcement is not optional",
          "Everyone recorded is told, every time, before the conversation starts. This is not a setting.",
        ),
        h("after", "After the call"),
        ul(
          "The transcript is **searchable** — you can find what was said months later.",
          "The app can draft a summary and suggested follow-ups from it.",
          "Log the outcome as a note or a task so it reaches My Day.",
        ),
      ],
    },
    {
      slug: "tasks-and-calendar",
      title: "Tasks, calendar and your own Google",
      summary: "Everything with a date, and two-way sync with your calendar.",
      keywords: ["tasks", "calendar", "google", "sync", "reminder", "due", "events", "todo"],
      routes: ["/calendar"],
      related: ["work-my-day", "notes-and-mentions"],
      body: [
        h("tasks", "Tasks"),
        p(
          "A task is how you make sure something comes back to you. Attach it to a customer and it shows on their record and in your My Day. Tasks created for you by the app — chase an overdue reorder, for example — arrive the same way.",
        ),
        h("calendar", "Calendar"),
        p("Tasks with dates, plus anything you add directly. Events can be shared with the team or kept private to you."),
        h("google", "Connecting your own Google"),
        steps(
          { do: "Connect Google once, in your calendar settings.", at: "/settings/calendar", then: "The same connection covers Calendar and Tasks." },
          { do: "Choose which to sync." },
        ),
        ul(
          "Sync is **two-way** — changes flow both directions.",
          "Your Google events arrive here as **private to you**.",
          "Google Tasks sync into a dedicated list, so they don't mix with your personal ones.",
        ),
        note(
          "An admin has to set Google up first",
          "Until they've configured and verified the connection, the Connect button won't appear. That's one setup for the whole workspace, not per person.",
        ),
      ],
    },
    {
      slug: "notes-and-mentions",
      title: "Notes and what stays private",
      summary: "Writing things down, and who can read them.",
      keywords: ["notes", "private", "pin", "mention", "comment", "record", "write"],
      routes: ["/notes"],
      related: ["the-contact-record", "tasks-and-calendar"],
      body: [
        p("The memory of the account. Anything you'd otherwise keep in your head or a spreadsheet belongs here."),
        h("what", "Worth writing down"),
        ul(
          "What was actually said on a call.",
          "Why they buy what they buy — a treatment they specialise in, a brand they won't touch.",
          "Anything about how they like to be contacted.",
          "Anything a colleague covering for you would need.",
        ),
        h("private", "Private notes"),
        warn(
          "A private note is private, including from admins",
          "Marking a note private means only you can read it. Nobody else sees it on the contact, in search, or anywhere else. Use it for judgements you wouldn't put in front of the customer — but remember a colleague covering your accounts can't see it either.",
        ),
        h("finding", "Finding them again"),
        p(
          "Notes appear on the record they're attached to, in the Notes screen, and in search — private ones only for you. Pin the ones that should be read first.",
        ),
        go("/notes", "Open Notes"),
      ],
    },
    {
      slug: "browse-orders",
      title: "Orders — and what you can't change here",
      summary: "Every order from your shop, plus your quotes.",
      keywords: ["orders", "order", "history", "status", "refund", "search", "browse"],
      gates: [{ kind: "commerce" }],
      routes: ["/orders"],
      related: ["what-revenue-means", "quote-to-order"],
      body: [
        p("Every order your shop has, searchable by number, customer, name or company, filterable by status and date."),
        warn(
          "This is a mirror, not an editor",
          "You cannot change an order here, and neither can the app. To refund, edit or cancel, do it in WooCommerce — the change appears here on the next sync.",
        ),
        h("statuses", "Which orders count"),
        p(
          "Only **completed** and **processing** orders count as revenue or as buying behaviour. Pending, cancelled, failed and refunded orders are all listed, but they don't feed anyone's spend or grades.",
        ),
        h("drafts", "Your quotes live here too"),
        p(
          "The drafts tab holds quotes you're building. They aren't real orders until you send them to the store — see [turning a quote into an order](/help/sales/quote-to-order).",
        ),
        go("/orders", "Open Orders"),
      ],
    },
    {
      slug: "merge-duplicates",
      title: "Merge duplicate contacts",
      summary: "One person, two email addresses — joining them up for good.",
      keywords: ["merge", "duplicate", "duplicates", "same person", "combine", "dedupe", "join"],
      gates: [{ kind: "role", min: "manager" }],
      related: ["how-customers-are-identified", "companies-and-accounts"],
      body: [
        p(
          "Because a customer is identified by their email, the same person ordering under a work address and a personal one is two customers until you say otherwise. That splits their spend and hides how valuable they are.",
        ),
        h("finding", "Finding them"),
        p(
          "The duplicates screen groups likely matches by shared phone number, or by name and company. Judgement is still yours — two people at the same clinic can share a surname.",
        ),
        h("merging", "Merging"),
        steps(
          { do: "Open the group and check they really are the same person.", at: "/contacts/duplicates" },
          { do: "Choose which record survives — usually the one with more history." },
          { do: "Merge.", then: "Spend, orders and history combine onto the survivor, and stay combined through every future sync." },
        ),
        note(
          "Your shop will keep re-importing the duplicate. That's expected.",
          "Your shop knows nothing about the merge and will keep sending both records forever. The app re-applies your decision on every rebuild, so it holds — you don't need to do anything.",
        ),
        warn(
          "Un-merging is only partly reversible",
          "Splitting them separates the figures again cleanly. But notes, tasks and conversations you moved onto the survivor while they were merged stay with the survivor. Merge when you're confident, not to see what happens.",
        ),
      ],
    },
    {
      slug: "find-anything",
      title: "Search and getting around",
      summary: "One shortcut that reaches everything.",
      keywords: ["search", "find", "cmd k", "shortcut", "navigate", "jump", "keyboard"],
      related: ["the-contact-record", "what-is-this-app"],
      body: [
        p("Press **⌘K** (or **Ctrl+K**) anywhere. It's almost always faster than navigating."),
        h("what", "What it searches"),
        ul(
          "Contacts, companies, orders and products.",
          "Deals, segments, campaigns and automations.",
          "Notes, tasks, conversations and calendar events.",
          "Your teammates.",
          "**These guides** — they appear last, so looking for a customer still gives you the customer.",
        ),
        h("tips", "Getting more out of it"),
        ul(
          "Two characters is enough to start.",
          "Phone numbers work however they're formatted — type the digits.",
          "Company names work, so \"the buyer from Bloomsbury\" is findable without their name.",
          "Results are ordered by value, so your biggest matching customer is first.",
        ),
        tip(
          "It respects what you can see",
          "Search never returns something your role can't open, so a result is always somewhere you can actually go.",
        ),
      ],
    },
  ],
};
