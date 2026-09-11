/**
 * Per-page help registry (client-safe data). The top-bar "?" opens a modal with a
 * fixed "How to use" tab (this file) and an on-demand "About this page" AI tab.
 * Keyed by route; longest-prefix match falls back to a section, then a generic entry.
 */
export interface PageHelp {
  title: string;
  summary: string; // one line: what this page is for
  howTo: string[]; // 3–6 concrete tips on using it well
}

export const PAGE_HELP: Record<string, PageHelp> = {
  "/": {
    title: "Store Pulse",
    summary:
      "Your whole store at a glance — how sales, orders, repeat customers and who-needs-a-nudge are all trending for the dates you choose. The friendliest place to start your day.",
    howTo: [
      "Pick a date range at the top; every KPI, chart and the activity feed update to it.",
      "Use the AI reading (generated on demand) for a plain-English summary of the period.",
      "Watch New vs Returning and the risk/health panel for early churn signals.",
      "The activity feed is scoped to what you can see — shared mail + your own.",
    ],
  },
  "/dashboard": {
    title: "My Day",
    summary:
      "Everything that needs you today, in one tidy list — tasks due, customers to chase and follow-ups. Clear it and you're on top of things.",
    howTo: [
      "Start here each morning: clear overdue tasks first, then today's.",
      "Reorder nudges flag customers due to buy again — reach out from the contact.",
      "Tick tasks off as you go; the top-bar badge tracks what's left.",
    ],
  },
  "/inbox": {
    title: "Conversations",
    summary:
      "Every chat with your customers in one place — email, SMS, WhatsApp, Telegram, live chat and calls, all in a single tidy thread.",
    howTo: [
      "Pick a conversation on the left; reply from the composer at the bottom.",
      "You see the shared company inbox + your own personal mailbox only — never a colleague's.",
      "Use 'Draft with AI' to get a reply suggestion you can edit before sending.",
      "Start a new conversation with the New button — search a contact or type an email/phone.",
    ],
  },
  "/contacts": {
    title: "Contacts",
    summary:
      "Everyone you do business with — customers and leads alike — with what they're worth, how they're doing, and who might be quietly drifting away.",
    howTo: [
      "Search or filter, then sort by spend, health or predicted value to prioritise.",
      "Click a contact for the full 360 — orders, comms, notes, deals and tasks.",
      "Import/export in bulk from Settings → Import / Export.",
    ],
  },
  "/companies": {
    title: "Companies",
    summary:
      "Your contacts grouped by the business they belong to, so you can see a whole account's value and activity at a glance.",
    howTo: [
      "Companies are derived from each contact's company field — keep that tidy for clean grouping.",
      "Open a company to see its people and combined spend.",
    ],
  },
  "/notes": {
    title: "Notes",
    summary:
      "Every note your team has jotted down, all in one place — pin one to a contact, deal or company, or just keep a reminder for yourself.",
    howTo: [
      "New note → write it, then choose what to attach it to (or leave standalone).",
      "Personal notes are visible only to you; shared notes to the whole team.",
      "Add a follow-up date and it shows up on the Calendar.",
      "Filter by Mine / type, or search the text; pin the important ones.",
    ],
  },
  "/leads": {
    title: "Lead Finder",
    summary:
      "Go find brand-new business — search local companies and we'll bring back their website, email and details, all ready for you to reach out.",
    howTo: [
      "Search a trade + location; results come back with website, email and company details.",
      "Review, then import the good ones as CRM contacts to start outreach.",
    ],
  },
  "/deals": {
    title: "Deals",
    summary:
      "Every opportunity you're working on — what it's worth, where it's up to and roughly when it might close.",
    howTo: [
      "Create a deal from a contact or here; set its value and stage.",
      "Move it through stages as it progresses; see conversion in Sales analytics.",
      "Attach notes and (with a payments plugin) raise invoices or payment links.",
    ],
  },
  "/pipeline": {
    title: "Pipeline",
    summary:
      "Your deals laid out as a friendly board — drag a card along as it moves forward, and see exactly where the money's sitting.",
    howTo: [
      "Drag a card between columns to change its stage.",
      "Each column totals its value so you can see where the money sits.",
    ],
  },
  "/winback": {
    title: "Win-back",
    summary:
      "Customers who've drifted away but are well worth a second hello — lined up so the most valuable come first.",
    howTo: [
      "Work the list top-down — highest past value first.",
      "Reach out from the contact; log the outcome as a note or task.",
    ],
  },
  "/automation": {
    title: "Automation",
    summary:
      "Set up gentle, automatic message journeys that reach the right customer at just the right moment — and you stay in control of what goes out.",
    howTo: [
      "Build a flow on the canvas: a trigger, then steps with waits and branches.",
      "Sends are approval-first by default — review before anything goes out.",
      "Turn a flow on when you're happy; watch it run per customer.",
      "The KPI strip and sends chart show what the engine actually delivered — sent vs failed, per day and per flow.",
      "Use the search and status filter to find a flow fast once the list grows.",
    ],
  },
  "/campaigns": {
    title: "Campaigns",
    summary:
      "One-off broadcasts to a segment — an offer, a heads-up, a newsletter — over email, SMS or WhatsApp, sent now or scheduled for later.",
    howTo: [
      "New campaign → pick a segment and channel; the audience estimate shows who's reachable before you commit.",
      "Start from a template or write fresh; {name} and {clinic} personalise per recipient.",
      "Send a test to yourself first — it always goes to your own email, whatever the channel.",
      "Consent is checked per person at send time — unsubscribed and do-not-contact members are skipped automatically.",
      "Scheduling and sending need a manager; drafts can be prepared by anyone in sales.",
      "A scheduled campaign is locked — cancel and duplicate if you need to change it.",
    ],
  },
  "/insights": {
    title: "AI Insights",
    summary:
      "Your AI-guided overview: the headline numbers, a plain-English reading of what changed, grounded advice, and the predictions and opportunities worth acting on.",
    howTo: [
      "Set the period at the top; the KPIs and Kaisha's reading re-derive for it.",
      "Press “Generate AI reading” for a written summary of what moved and why.",
      "Every advice card cites the number it's based on — click through to act on it.",
      "Need to dig in? “Chat with Kaisha” opens the full copilot.",
    ],
  },
  "/analytics": {
    title: "Analytics",
    summary:
      "Deep-dive reporting behind the day-to-day. Cohorts and the RFM grid stay all-time by design — they need every customer's full history.",
    howTo: [
      "Use the rail on the left to jump between Money, Acquisition & retention, Products, Customers and Store activity.",
      "Each section opens with one computed sentence — the finding — and the panels beneath it are the working.",
      "Set the date range; every windowed figure re-derives for it. Add a comparison to turn the KPI strip into deltas.",
      "Margin is not shown anywhere: cost of goods is switched off store-wide, so the figure would be blank rather than wrong.",
    ],
  },
  "/analytics/sales": {
    title: "Sales analytics",
    summary:
      "How your deals are really doing — whether the pipeline is filling faster than it clears, what your win rate is, and why deals are being lost.",
    // No date picker exists on this route: the strip is all-time and the flow
    // chart is a fixed six months, so "filter by period" was never true.
    howTo: [
      "Read the sentence at the top first — it is the verdict the numbers add up to.",
      "Check the loss reasons: they are free text, so blanks show up as 'No reason recorded'.",
    ],
  },
  "/analytics/website": {
    title: "Website",
    summary:
      "What people get up to on your site and how your popups are landing — straight from your tracking snippet.",
    howTo: ["Check top pages and events.", "Tune popups in Settings → Tracking."],
  },
  "/segments": {
    title: "Segments & lists",
    summary:
      "Two ways to group customers: smart segments follow rules (spend, tags, recency) and update themselves on every sync; lists are hand-picked and only change when you edit them. Both target campaigns, automations and pushes.",
    howTo: [
      "Build a smart segment from conditions, or a list by hand-picking contacts.",
      "Use either as the audience for a campaign, automation or push.",
      "Lists are ideal for VIPs, event invites, or any set rules can't express.",
    ],
  },
  "/orders": {
    title: "Orders",
    summary:
      "Every order imported from your WooCommerce store — who bought and what it came to.",
    howTo: [
      "Search by order number, customer, email or company; filter by status with the chips.",
      "Pick an Order date range to see just that period — the counts update with it.",
      "Click a customer to jump to their contact 360, or their company for the whole account.",
      "Orders are read-only here — refunds and edits happen in the store itself.",
    ],
  },
  "/products": {
    title: "Products",
    summary:
      "How each product is selling — your best performers, revenue by product, and exactly who's buying what.",
    howTo: ["See best sellers and revenue by product.", "Drill into a product for its buyers."],
  },
  "/calendar": {
    title: "Calendar & tasks",
    summary:
      "The shared company calendar plus your own — meetings, follow-ups and deal dates — with your open tasks alongside, grouped by overdue, due today and upcoming.",
    howTo: [
      "New event → choose Company (whole team sees it) or Private (just you).",
      "Tick a task in the side panel to complete it; click through to its contact.",
      "Task due dates, note follow-ups and deal close dates fold in automatically.",
      "Connect your personal Google Calendar in avatar → Quick settings → Calendar.",
    ],
  },
  "/kaisha": {
    title: "Kaisha",
    summary:
      "Your AI sidekick for the CRM — ask it anything about your customers, get a hand drafting messages, and let it suggest what to do next.",
    howTo: [
      "Ask in plain English about customers, orders or what to do next.",
      "It proposes; you approve before anything is sent or changed.",
    ],
  },
  "/settings": {
    title: "Settings",
    summary:
      "Make the CRM feel like yours — your own preferences live here, plus company-wide setup if you're an admin.",
    howTo: [
      "Personal tabs (Account, My email, Preferences) are just for you.",
      "Admins also get company Connectors, Chat, Brand and Data.",
      "Quick everyday settings live in the avatar → Quick settings popup.",
    ],
  },
  // Covers every /help/* route through the prefix walk below, so the "?" button
  // stays useful while you're reading. /help is also in PageIntro's HIDE_INTRO —
  // the guides home renders its own heading, because PageHeader would suppress
  // its title on seeing this key and PageIntro is suppressed too, leaving none.
  "/help": {
    title: "Help & guides",
    summary: "How to use this app — the daily work, what the numbers mean, and the things that surprise people.",
    howTo: [
      "Search the guides, or browse by section.",
      "Nothing is hidden: articles about features you can't use are badged rather than removed.",
      "The badge tells you whether it's your access level or a switched-off plugin.",
      "Ask Kaisha a 'how do I…' question and she'll point you at the right guide.",
    ],
  },
};

const GENERIC: PageHelp = {
  title: "This page",
  summary: "Part of your CRM.",
  howTo: [
    "Use the toolbar controls to filter, search or create.",
    "Open the 'About this page' tab for an AI explanation tailored to your data.",
  ],
};

/** Longest-prefix lookup: exact route → two-segment section → first segment → generic. */
export function getPageHelp(path: string): PageHelp {
  if (PAGE_HELP[path]) return PAGE_HELP[path];
  const two = path.split("/").slice(0, 3).join("/");
  if (PAGE_HELP[two]) return PAGE_HELP[two];
  const one = `/${path.split("/")[1] ?? ""}`;
  if (PAGE_HELP[one]) return PAGE_HELP[one];
  return GENERIC;
}
