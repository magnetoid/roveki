import type { ChangelogEntry } from "./types";

/** Changelog entries for the 0.4.x line. New releases append to the TOP of the
 * current-minor file (ADR 0018 — one release, one entry). */
export const ENTRIES_0_4: ChangelogEntry[] = [
  {
    version: "0.4.99",
    date: "2026-07-12",
    title: "Data-integrity audit no longer false-flags subscriber contacts",
    changes: [
      "The admin data-integrity audit was reporting 4 failures that weren't real problems: it assumed every contact came from a paid order, but imported subscribers and manually-added contacts also live in the customer table with no order history (so their RFM/lifecycle fields are legitimately empty). The order-based checks now correctly scope to paid buyers, so the audit reads a true 15/15 on healthy data while still catching a genuine buyer with missing fields.",
    ],
  },
  {
    version: "0.4.98",
    date: "2026-07-12",
    title: "Per-user notification preferences (in-app vs browser)",
    changes: [
      "Settings → Notifications is now organised into clear per-user sections — In-app notifications, Browser notifications and Chat presence — so you can choose how you're notified and it stays that way on your account.",
      "New account-level “Send notifications to my browser” switch: turn it off to pause browser/desktop pop-ups on every device at once (without un-enabling each device), or on to receive them even when the CRM isn't open. Enabling per-device permission still uses the control at the top of the page.",
      "The in-app toast + sound toggles still let you silence the pop-ups while the bell keeps a full record — nothing is lost, it just stops interrupting.",
    ],
  },
  {
    version: "0.4.97",
    date: "2026-07-12",
    title: "“Customers” back button keeps your filters",
    changes: [
      "On a contact page, the “← Customers” back link now returns you to the contacts list exactly as you left it — filters, sort and scroll position intact — instead of resetting to an unfiltered list (reported via feedback). Opening a contact directly still falls back to the full list.",
    ],
  },
  {
    version: "0.4.96",
    date: "2026-07-12",
    title: "Cleaner Products page",
    changes: [
      "Removed the “Turn this into an automation” tip box from the Products page to keep it focused on the data.",
    ],
  },
  {
    version: "0.4.95",
    date: "2026-07-12",
    title: "Faster dashboard, analytics and company pages (internal caching)",
    changes: [
      "Added a read-through cache in front of the heaviest store-wide queries — the Store Pulse dashboard KPIs/trends/mixes, analytics aggregates (spend percentiles, monthly revenue), order-status counts and company rollups. Repeat page views now serve these from cache instead of recomputing the same SQL every time, so the pages load noticeably faster.",
      "The cache refreshes automatically the moment a WooCommerce sync or analytics recompute finishes, so numbers stay live — nothing is ever more than ~1 minute stale even between refreshes.",
      "Works with or without a Redis/KV add-on: when one is configured the cache is shared across all servers; without it, each server still caches in memory. Purely a speed optimisation — it can never change or block what you see.",
    ],
  },
  {
    version: "0.4.94",
    date: "2026-07-12",
    title: "Store Pulse now shows pennies",
    changes: [
      "The Store Pulse dashboard KPIs were hard-coded to whole pounds and ignored the “Show pennies” setting — they now honour it like the rest of the app, so pennies show when the setting is on (it's on by default; Settings → Project preferences).",
    ],
  },
  {
    version: "0.4.93",
    date: "2026-07-12",
    title: "Quick-edit a contact in one popup",
    changes: [
      "A new “Quick edit” button on a contact opens a popup to change company/clinic, phone, WhatsApp, agreed pricing, customer type and account status all at once — instead of hunting the separate inline controls. Company and phone are now editable here for the first time.",
      "Name and email stay read-only (they come from the store record and are the dedup key).",
    ],
  },
  {
    version: "0.4.92",
    date: "2026-07-12",
    title: "Deals view toggle says “Pipeline”; contact edit links cleaned up",
    changes: [
      "The Deals ↔ board view toggle now reads “List / Pipeline” (was “List / Board”), matching the Pipeline page title.",
      "The “edit” links on a contact (WhatsApp, agreed pricing) are no longer underlined — they read as subtle actions.",
    ],
  },
  {
    version: "0.4.91",
    date: "2026-07-12",
    title: "HTML & newsletter templates (drag-drop designer)",
    changes: [
      "Templates can now be designed HTML emails / newsletters, not just plain text. “New HTML email” opens the same full-screen drag-drop designer that Campaigns use — headings, images, buttons, columns — and the design is re-editable any time. Plain SMS/text templates keep the quick inline editor.",
      "Templates now show an HTML badge, and personalization tokens ({first_name}, {company}, {clinic}, {product}…) work in both plain and HTML templates, filled per recipient when sent.",
      "These templates are shared across the app — pick them in Campaigns, automation send-steps and the inbox composer.",
    ],
  },
  {
    version: "0.4.90",
    date: "2026-07-12",
    title: "Automation canvas is always a white whiteboard",
    changes: [
      "The automation builder canvas now stays a light whiteboard (white surface with grey dots) even when the app is in dark mode, so the flow is easier to read. Node cards and the side panel keep the app theme.",
    ],
  },
  {
    version: "0.4.89",
    date: "2026-07-12",
    title: "Fix: full-screen builders were 404'ing in production",
    changes: [
      "Opening the full-screen builder for an automation, campaign or landing page showed a blank screen / “This page could not be found” — but only on the live site, never in local testing. The deploy was silently dropping those three /build pages: a stray rule meant to skip the local build output folder also matched the app's own “build” route folders and stripped them from every deploy. Anchored the rule so it only skips the real output folder. The builders open normally again.",
    ],
  },
  {
    version: "0.4.88",
    date: "2026-07-11",
    title: "Appearance is its own settings tab",
    changes: [
      "Theme, font, text size and table density now live under Settings → Appearance, alongside Account and Preferences — they were previously buried as a card inside the Account page.",
    ],
  },
  {
    version: "0.4.87",
    date: "2026-07-11",
    title: "Ask Kaisha about your numbers",
    changes: [
      "Kaisha can now answer analytics questions from real data: revenue and orders by month, best-selling products, cross-sell affinity (“what do buyers of X also buy?”) and customer spend percentiles. Every figure comes from a query — it never estimates a number it can look up.",
      "This adds the “ask your data” layer on top of the CLV/churn scores and the automatic store-insight narrative the app already had.",
    ],
  },
  {
    version: "0.4.86",
    date: "2026-07-11",
    title: "Deals & Pipeline are one place now",
    changes: [
      "The sidebar had separate “Deals” and “Pipeline” items for the same opportunities — now there's a single Deals entry with a List / Board toggle at the top of the page. Both views stay in sync and the nav highlights correctly on either.",
      "The Deals summary cards now match the rest of the app's stat cards (with subtle colour accents).",
    ],
  },
  {
    version: "0.4.85",
    date: "2026-07-11",
    title: "Landing pages: full-screen builder",
    changes: [
      "Landing pages now open in a full-screen builder like campaigns and automations — a guided checklist (Content → Lead form → SEO → Publish) with a Publish button that stays locked until the page has content and a valid web address.",
      "Everything saves as you go, the lead form and SEO are edited right there, and the visual designer opens from the Content step. Creating a page (or clicking a draft) drops you straight into the builder; published pages still open their stats + submissions.",
    ],
  },
  {
    version: "0.4.84",
    date: "2026-07-11",
    title: "One campaign builder — duplicate, resend & real-contact preview",
    changes: [
      "Duplicate and “Resend to non-openers” now open the full-screen builder directly (they used to drop you into the old single-page form). The old composer is gone — there’s one place to build a campaign.",
      "The builder preview can now use a real contact: search for someone and see the email/text with their actual name, company and details filled in — not just a sample.",
      "Resend drafts now show their live non-opener reach in the builder too.",
    ],
  },
  {
    version: "0.4.83",
    date: "2026-07-11",
    title: "Automation: opens & clicks per step",
    changes: [
      "Automation email steps are now tracked — the canvas (and analytics overlay) shows how many recipients opened and clicked each send, not just how many were sent.",
      "Those emails also gained a proper one-click unsubscribe footer and List-Unsubscribe header (the same consent-safe opt-out campaigns use) — an opt-out here blocks future email but is never sent to Omnisend.",
    ],
  },
  {
    version: "0.4.82",
    date: "2026-07-11",
    title: "Campaign builder: real previews, a review step, and templates",
    changes: [
      "The builder’s preview now shows the message the way a recipient sees it — personalization tokens filled in with a sample contact, an inbox-row view of the sender + subject + preview text, and a light/dark toggle. SMS/WhatsApp get a rendered chat-bubble preview.",
      "Sending now goes through a “Review & send” screen — audience and reachable count, channel, subject (and A/B), and timing, plus any warnings — instead of a bare confirm.",
      "“New campaign” now offers ready-made templates (Welcome, Restock reminder, Win-back, Newsletter) alongside Blank — pick one and it opens in the builder with the subject and content filled in.",
    ],
  },
  {
    version: "0.4.81",
    date: "2026-07-11",
    title: "Campaigns: full-screen builder with a send checklist",
    changes: [
      "New campaigns now open in a full-screen builder — a guided checklist (Audience → Channel → Subject → Content → Schedule) with a green tick per section and a Send button that stays locked until everything’s ready. It keeps the app top bar and hides the sidebar, like the automation builder.",
      "Everything saves as you go, there’s a live reachable-audience count, a one-click test-to-me, subject A/B testing, and “send now or schedule”. Email content still opens the visual designer; SMS/WhatsApp get an inline editor with personalization tokens.",
      "Clicking a draft campaign (or “New campaign”) drops you straight into the builder; finished campaigns still open their report. Duplicate and resend-to-non-openers are unchanged.",
    ],
  },
  {
    version: "0.4.80",
    date: "2026-07-11",
    title: "Automation builder keeps the top bar + Lato is the default font",
    changes: [
      "Clicking an automation now opens the full-screen canvas builder directly (it used to land on the tabbed detail view). The builder keeps the app’s top bar, hides the sidebar and runs the canvas edge-to-edge — with an “Overview” link for its stats, approvals, enrollments and goal.",
      "Lato is now the default app font. If you’d picked a specific font it’s untouched; Montserrat is still available in Settings → Account → Appearance.",
    ],
  },
  {
    version: "0.4.79",
    date: "2026-07-11",
    title: "Prettier help popup + a refreshed About page",
    changes: [
      "The “?” help popup is bigger and its “About this page” AI reading is now properly formatted — real headings, bold, bullet lists and links instead of a wall of raw text — with a tidy loading skeleton and a clearer empty state.",
      "The “About this app” tour page got a visual refresh: a layered hero with live stats, numbered section headers for easier scanning, and feature cards that light up with their category colour on hover.",
    ],
  },
  {
    version: "0.4.78",
    date: "2026-07-11",
    title: "Kaisha can see the sales pipeline",
    changes: [
      "Kaisha (the AI copilot) can now read the sales pipeline — ask “which deals are stuck?” and it lists open deals that have gone quiet (no update in a while), ranked by value, plus a pipeline snapshot by stage and the deals on any customer. (Only when the Deals plugin is on.)",
      "It also got a proper “overdue reorders” list and can pull all at-risk customers, not only the VIPs — so it stops saying it lacks access when the data is right there.",
    ],
  },
  {
    version: "0.4.77",
    date: "2026-07-11",
    title: "Automation: full-screen visual builder",
    changes: [
      "Automations now open in a full-screen canvas builder (like the email designer) — the whole viewport for your flow, an editable name up top, and no cramped tab.",
      "Add a step between any two steps with the “+” button on a connector, not just at the end. Turn on “Analytics” to overlay sent / open / click / conversion on each step. “Test” walks a real contact through the flow to show which branch they'd take — nothing is sent.",
      "“New automation” now opens one chooser — Blank canvas, From template, or Generate with AI — landing you straight in the builder. Activating shows a review summary and blocks going live until the flow is valid.",
      "The automation page keeps its stats, goal, approvals and enrollments; its Canvas tab is now a preview with an “Open builder” button.",
    ],
  },
  {
    version: "0.4.76",
    date: "2026-07-11",
    title: "Personal settings on one page + more fonts",
    changes: [
      "The floating “Quick settings” popup is gone — everything personal now lives on one page: Settings → Account. It has your Appearance (theme, font, text size, table density), calling number and security all together, and the appearance controls apply instantly.",
      "The Font picker now offers 12 typefaces (Montserrat, Inter, Poppins, Roboto, Open Sans, Lato, Nunito, Work Sans, Manrope, DM Sans, Plus Jakarta Sans, Figtree) plus your system font — all self-hosted, so nothing is fetched from Google at runtime.",
    ],
  },
  {
    version: "0.4.75",
    date: "2026-07-11",
    title: "Appearance settings in your account",
    changes: [
      "Settings → Preferences now has an Appearance section with Theme, Font, Text size and Table density — previously these only lived in the avatar “Quick settings” popup, so they were easy to miss. Changes apply instantly.",
    ],
  },
  {
    version: "0.4.74",
    date: "2026-07-11",
    title: "UX/UI polish across the app",
    changes: [
      "Dialogs got safer and faster: pressing Enter now submits create forms (contact, deal, event), a stray click outside a dialog can no longer wipe what you've typed, keyboard focus stays inside open dialogs and returns to where you were on close, and creating a contact offers an “Open profile” shortcut.",
      "One colour language for order statuses everywhere — the same order no longer looks “cancelled-grey” on one page and “alarm-red” on another. Toggle switches, search boxes, pagination and empty states now use one consistent style across all pages.",
      "Better on phones: the top bar no longer squeezes the page title away, and the Orders, Segment and Products tables scroll sideways instead of silently hiding columns (Date is always visible on Orders now).",
      "Navigation: Invoices has a menu item (Stripe plugin), Server & app appears in the Super Admin sidebar, the inbox is called “Conversations” everywhere, and settings pages now show a loading skeleton when switching tabs.",
      "Feedback: sign-out shows progress and reports failures, dismissing a notification tells you if it couldn't be deleted, and the campaign audience count shows a Retry link if it fails instead of spinning forever.",
    ],
  },
  {
    version: "0.4.73",
    date: "2026-07-10",
    title: "Search results redesign",
    changes: [
      "The ⌘K search results got a visual refresh: each result now has a colour-coded type icon, a two-line layout (name over detail), and the part that matched your text is highlighted so you can see why it came up.",
      "Added a footer with keyboard hints (navigate / open / close) and a live result count, a roomier panel, and a clearer empty state.",
    ],
  },
  {
    version: "0.4.72",
    date: "2026-07-10",
    title: "Top-bar search now searches the whole app",
    changes: [
      "The ⌘K search (top bar) now looks across the whole app: contacts, companies, deals, products, notes, tasks, conversations, segments, campaigns, automations, calendar events and team — not just the first four. Results are grouped by type.",
      "Contact matching is stronger: you can now find a contact by phone number, company or customer key, on top of name and email.",
      "It stays context-aware — searching from the Contacts page still leads with (and digs deeper into) contacts. Private notes, private calendar events and private mailboxes are only searched for people allowed to see them, and plugin-gated types (deals, products, campaigns, automations) only appear when that plugin is on.",
    ],
  },
  {
    version: "0.4.71",
    date: "2026-07-10",
    title: "Contacts: sort columns high/low + tidier header",
    changes: [
      "Sort the Contacts list by clicking the arrow on a number column — Orders, Spent, Predicted CLV, Churn, Recency, Last contact and Next order. Click once for high→low, again for low→high; the active column shows which way it's sorted.",
      "The “Columns” button moved up next to Add contact in the page header, and the duplicate “Find duplicates” button was removed from this page (it's still in the left menu under System).",
    ],
  },
  {
    version: "0.4.70",
    date: "2026-07-10",
    title: "Contacts: pick your columns",
    changes: [
      "The Contacts table now has a “Columns” button (top-right) that opens a checklist to show or hide any column — Orders, Spend, Predicted CLV, Churn, RFM, Lifecycle, Health, Recency, Last contact, Band, Next order, Reorder. The Customer column always stays. “Reset” brings them all back.",
      "Your choice is saved to your account, so the same columns follow you across every device and browser you sign in on.",
    ],
  },
  {
    version: "0.4.69",
    date: "2026-07-10",
    title: "Turn-on-notifications prompt",
    changes: [
      "A slim banner now invites you to switch on push notifications on each device you use, so new tasks, messages and approvals arrive as desktop/phone popups even when the app is closed. It only appears when this device hasn't been enabled yet, and “Not now” hides it for two weeks. (Push was already set up server-side — nobody had turned it on, so no popups were being delivered.) You can always manage it in Settings → Preferences.",
    ],
  },
  {
    version: "0.4.68",
    date: "2026-07-10",
    title: "Bug sweep: GDPR completeness, consent & flow-validation fixes",
    changes: [
      "GDPR erasure now also removes personal data on messages, calls and live-chat sessions that arrived BEFORE the person was linked to a contact — those were matched only by email/phone and could otherwise survive a deletion recorded as complete.",
      "A data-access (SAR) export now discloses everything erasure deletes, including live-chat sessions, prospect records, automation history and push subscriptions — the export and delete now cover exactly the same data.",
      "An automation with a conversion goal no longer messages someone who already converted while an approval was pending — the goal is re-checked at approval time and the contact exits as a conversion instead.",
      "A Telegram message sent by typing the chat id directly (without picking the contact) now honours that contact's “Do not contact” setting, matching every other channel.",
      "The automation builder now rejects an invalid flow where a normal step's connector is wired to a branch output, which would have silently dropped every following step.",
    ],
  },
  {
    version: "0.4.67",
    date: "2026-07-10",
    title: "Debug sweep: privacy, consent & data-safety fixes",
    changes: [
      "Deleting a contact's data (GDPR erasure) now removes ALL of their personal data — messages, calls, complaints, documents, enrichment, invoices, landing submissions and more. Previously only a handful of tables were cleared while the rest silently remained. Export now includes the same, so a data-access request is complete too.",
      "Web push notifications now respect the “Do not contact” switch, like every other channel — a contact who has opted out will no longer receive a broadcast push.",
      "The landing-page editor can no longer overwrite a live page with a blank one if the saved design fails to load, and the inbox reply box can't send the same message twice on a fast double keyboard-shortcut.",
      "MCP (AI assistant) actions made with a personal key are now recorded against that user, not a generic admin. Contact-import handles a rare concurrent-duplicate cleanly instead of failing a whole batch. Settings saves no longer risk overwriting each other when a background sync writes at the same moment. Store Pulse order data is gated by the Commerce plugin. Plus internal safety guards on the campaign and automation engines.",
    ],
  },
  {
    version: "0.4.66",
    date: "2026-07-10",
    title: "Super Admin → Server & app: full technical overview",
    changes: [
      "New Super Admin page showing everything the app runs on: hosting platform and runtime (region, versions, memory), database size with the largest tables, file storage (documents + backup archives), every external service and what it's used for, scheduled jobs with their last activity, and a map of the codebase structure.",
      "Cost attribution: Twilio spend is read live from its billing API for the current month; for providers without a readable billing API you can enter monthly estimates per service and see the app's total running cost.",
    ],
  },
  {
    version: "0.4.65",
    date: "2026-07-10",
    title: "Bug sweep: 7 fixes from a full-app review",
    changes: [
      "Fixed the notifications drawer failing to load for team members without store-revenue access — the activity feed query crashed for those roles.",
      "Store Pulse order data now enforces the same role permissions as the page — roles without commerce access can no longer read order revenue through the API.",
      "Automations can no longer get permanently stuck: if an approval was interrupted mid-send (e.g. a timeout), the contact's automation silently froze forever — a recovery sweep now resumes them automatically.",
      "A message arriving twice from the provider (webhook retries, overlapping mail polls) can no longer create duplicate inbox entries or apply a STOP/unsubscribe twice — enforced at the database level.",
      "Large campaign sends no longer overrun their time slot: the sender now stops cleanly at the budget and returns unsent recipients to the queue for the next 5-minute tick (previously up to ~100 recipients could be stranded for 30 minutes), and automations always get their share of each tick during big broadcasts.",
      "Delivery-status callbacks from Twilio now verify their signature correctly on Vercel (it was silently never matching), and a malformed contacts filter value can no longer error the contacts list.",
    ],
  },
  {
    version: "0.4.64",
    date: "2026-07-10",
    title: "Backups: same safety, far less data transfer",
    changes: [
      "The off-platform backup to Google Drive now runs every 6 hours instead of hourly. Each run re-reads some large tables (like the message history) in full, so running it hourly was quietly moving a lot of data over the network every day — a chunk of what recently strained the database's transfer allowance. Fast recovery from a bad deploy is handled instantly by the database's built-in point-in-time restore, so the Drive copy doesn't need to be minute-fresh. Weekly full backups, checksums, retention and failure alerts are unchanged.",
    ],
  },
  {
    version: "0.4.63",
    date: "2026-07-10",
    title: "Forgot your password? Reset it by email",
    changes: [
      "The sign-in screen now has a “Forgot your password?” link. Enter your email and we send a secure, single-use link that lets you set a new password and sign straight in — no need to ask an admin.",
      "The reset link expires after 1 hour and works only once, and requesting one never reveals whether an email is registered. If you have two-factor authentication on, you'll still be asked for your code after resetting — a reset can't skip 2FA.",
      "Needs outbound email to be configured (Settings → Connectors); the link is otherwise unavailable.",
    ],
  },
  {
    version: "0.4.62",
    date: "2026-07-09",
    title: "Security & reliability hardening (bug-report sweep)",
    changes: [
      "Web push is safer: unsubscribing now requires proof you own the subscription (so nobody can bulk-unsubscribe your push audience by guessing endpoints), and both subscribe/unsubscribe are rate-limited against spam.",
      "Google Calendar & Tasks sync failures are no longer swallowed silently — they're logged, so a sync that's actually broken can be spotted instead of looking healthy while data drifts.",
      "Data exports (customers, cadence, products, segments) now return a clear error message if something goes wrong instead of a blank error page.",
      "Adding a contact that already exists now always shows the friendly “already exists” message, even under a rare double-submit.",
      "Deploys now fail fast with a clear message if a required setting is missing, instead of the app starting up and erroring on every page.",
      "Plus smaller fixes: outbound-request connection cleanup on retries, tidier push sender defaults, and backup connection-test housekeeping.",
    ],
  },
  {
    version: "0.4.61",
    date: "2026-07-09",
    title: "Reliability: deploy backups no longer strain the database quota",
    changes: [
      "Changed how we back up before deploying. We used to pull a full copy of the database over the network before every release, which was quietly eating into the database's data-transfer allowance and recently helped tip it over — briefly taking the app down. Deploy rollback now uses the database's built-in point-in-time restore (instant, no data transfer), so releases are safer and can't exhaust the quota. A full off-platform copy is still available on demand.",
    ],
  },
  {
    version: "0.4.60",
    date: "2026-07-08",
    title: "Call logging + “Last contacted”",
    changes: [
      "Log a call from any contact — pick an outcome (Reached, No answer, Left voicemail, Busy, Call back, Wrong number, Not interested) with an optional note. It lands on the contact's timeline, and you can add a follow-up that creates a callback task assigned to you.",
      "New “Last contact” column on Contacts, plus a filter to find everyone you haven't reached in 7 / 14 / 30 / 90 days (or never) and a “Last contacted” sort — so reps can work the list by who's overdue a call. Counts any outbound touch: call, email or SMS.",
    ],
  },
  {
    version: "0.4.59",
    date: "2026-07-08",
    title: "Fix: production deploys were failing (code-backup function over Vercel's size limit)",
    changes: [
      "Production and preview deploys had been failing to build. Cause: the “Back up code” feature bundled the entire source tree — and its dependencies — into one serverless function (2.5 GB, over Vercel's 250 MB limit). Removed that bundling, so deploys build cleanly again.",
      "Code backup now runs from a local or self-hosted deployment (where the source is on disk) and shows a clear note on serverless hosts. Existing code archives on Google Drive remain downloadable.",
    ],
  },
  {
    version: "0.4.58",
    date: "2026-07-08",
    title: "GDPR export & delete moved to Settings → Data",
    changes: [
      "Exporting or permanently deleting a contact's CRM data (for a data-subject access or erasure request) now lives in Settings → Data under “Privacy & data requests” — search a contact, then Export or Delete. It's no longer on the individual contact page, keeping these irreversible admin actions in one deliberate place.",
    ],
  },
  {
    version: "0.4.57",
    date: "2026-07-08",
    title: "Lead Finder: shared saved searches + spot who's already a customer",
    changes: [
      "Every Lead Finder search is now saved and shared with the whole team as a collapsible list — re-open any search any time without re-scraping Google. A Refresh button re-runs it when you want fresh results.",
      "Results are cross-referenced against your customers: a green “Customer · has orders” badge marks businesses you've already shipped to, amber “Known contact” marks ones already in your contacts — each links straight to the record, and a “Hide businesses we already serve” toggle filters them out.",
      "Add a business straight into your contacts from the results with one click.",
    ],
  },
  {
    version: "0.4.56",
    date: "2026-07-08",
    title: "Fixes: Orders page restored + safer calls, chat and webhooks",
    changes: [
      "Fixed a bug that stopped the Orders page and the Store Pulse “Orders” widget from loading — both work again.",
      "Store Pulse “Last 7 / 30 / 90 days” now covers exactly that many days (it had been including one extra day).",
      "The New call dialog no longer replaces a phone number while you’re typing it in.",
      "Click-to-call is safer: a number marked “Do not contact” can no longer be dialled by picking a different contact. Inbound SMS/WhatsApp webhooks now re-verify Twilio’s signature, and the public live-chat widget is rate-limited against spam.",
      "Corrected the push-notification contact address to info@dermadirect.co.uk.",
    ],
  },
  {
    version: "0.4.55",
    date: "2026-07-07",
    title: "Browser softphone — calling foundation",
    changes: [
      "Groundwork for calling from the browser (instead of ringing your phone first): Settings → Twilio has a new Browser softphone card to enter a Twilio API Key + TwiML App, with step-by-step setup notes. Once configured, the app can mint secure calling tokens.",
      "The in-browser dialpad itself is the next step — it needs your Twilio Console setup first so it can be tested live.",
    ],
  },
  {
    version: "0.4.54",
    date: "2026-07-07",
    title: "Back up the app's code to Google Drive",
    changes: [
      "Super Admin → Backups has a new Code backups section: one click archives the app's own source code to your Google Drive as a .tar.gz, alongside the database backups. Each run is listed with its size and file count, and can be downloaded.",
      "Secrets (.env files), dependencies (node_modules) and build output are never included in the archive.",
    ],
  },
  {
    version: "0.4.53",
    date: "2026-07-07",
    title: "Pipeline redesigned — a real funnel, no more side-scrolling",
    changes: [
      "The Pipeline no longer scrolls sideways. Up top is a funnel overview — one proportional bar per stage — and below, the stage tiles now wrap neatly into rows that fit the page (2, 3 or 4 across depending on screen width).",
      "Each stage tile keeps its colour, deal count and value, and every deal still opens the detail panel to move it along. Cleaner to scan, everything on one page.",
    ],
  },
  {
    version: "0.4.52",
    date: "2026-07-07",
    title: "Hardened call webhooks + your calling number follows you",
    changes: [
      "Settings → Twilio can now require a valid Twilio signature on every call webhook (bridge, recording, status, transcript) — an extra layer beyond the URL secret. Turn on “Verify Twilio signatures” once your public URL is stable.",
      "Your click-to-call number is now saved to your account, not just this browser — set it under Your account → Calling number, and it follows you across devices (the New call dialog fills it in automatically).",
    ],
  },
  {
    version: "0.4.51",
    date: "2026-07-07",
    title: "Calendar: Personal / Shared / Both views",
    changes: [
      "The Calendar has a new view switcher. Personal shows just your own events, tasks, follow-ups and deals; Shared shows the team's shared calendar plus scheduled automation sends; Both shows everything you can see (the default).",
      "Your choice is remembered per device, so the Calendar opens the way you left it.",
    ],
  },
  {
    version: "0.4.50",
    date: "2026-07-07",
    title: "Orders widget on Store Pulse",
    changes: [
      "Store Pulse has a new Orders widget with its own date window (last 7 / 30 / 90 days, this month, this year, all time) — separate from the page's Period picker.",
      "Toggle any order status on or off (processing, completed, on-hold, refunded…) to include or exclude it from the widget's order count, revenue total and the recent-orders list. Each order links straight to its detail.",
    ],
  },
  {
    version: "0.4.49",
    date: "2026-07-07",
    title: "Shared tasks: assign a colleague + add watchers",
    changes: [
      "Tasks are now shareable with your team: assign a task to a colleague (they get a notification), and add watchers who are notified the moment it's completed. Pick watchers when creating a task; each task shows how many people are watching.",
    ],
  },
  {
    version: "0.4.48",
    date: "2026-07-07",
    title: "Sharper chart lines",
    changes: [
      "Line, area and combo charts (and the KPI sparklines) now draw straight, sharp segments between points instead of smoothed curves.",
    ],
  },
  {
    version: "0.4.47",
    date: "2026-07-07",
    title: "Roomier notifications you can tidy one at a time",
    changes: [
      "The notifications drawer is now wider, and each notification expands on click to show its full detail. You can remove notifications one at a time with the ✕ on each, or use Clear all — not just Mark all read.",
    ],
  },
  {
    version: "0.4.46",
    date: "2026-07-07",
    title: "Drill into company numbers + open any order",
    changes: [
      "On a company page the stat cards are now clickable: Orders, Total spend and Last order open that company's orders (still filterable by status and date), and Contacts / Predicted value jump to the people at the company.",
      "Every order is now openable — click an order number to see its full detail: line items, totals, tax, shipping, refunds and coupons.",
    ],
  },
  {
    version: "0.4.45",
    date: "2026-07-07",
    title: "Call options in Settings → Twilio",
    changes: [
      "Settings → Twilio now has a Call options card: turn call recording on/off (with an editable spoken notice), set how long your phone rings, enable voicemail detection, and toggle transcription and AI insights (summary, action items, follow-up). Applies to every call.",
    ],
  },
  {
    version: "0.4.44",
    date: "2026-07-07",
    title: "Live call popup + tidier call entries in Conversations",
    changes: [
      "Placing a call now shows a live popup in the bottom-right corner — who you're calling, a recording indicator and a running timer — with a Hang up button to end the call from your screen. It stays private to you (only whoever placed the call sees it).",
      "A finished call now shows in Conversations as a compact link (“Phone call — 3m 42s · View conversation →”) instead of the whole transcript inline; the recording and full transcript still live in the Calls view.",
    ],
  },
  {
    version: "0.4.43",
    date: "2026-07-07",
    title: "Safety net: local database backup before every deploy",
    changes: [
      "Reliability safeguard: every production deploy is now preceded by a local database snapshot, so a bad release can be reverted quickly. Taken with “pnpm db:backup:local” (saved locally, never committed) and enforced automatically before pushes that deploy to production.",
    ],
  },
  {
    version: "0.4.42",
    date: "2026-07-07",
    title: "Show money with or without decimals",
    changes: [
      "New option in Settings → Project preferences: display money with pennies (£1,234.56) or as whole numbers (£1,235), applied consistently across the whole app. An admin sets it once for everyone.",
    ],
  },
  {
    version: "0.4.41",
    date: "2026-07-07",
    title: "New Twilio settings tab",
    changes: [
      "Settings → Twilio is a new dedicated home for your SMS, WhatsApp and voice setup: all the credentials in one place, plus a read-only list of your Twilio phone numbers and what each can do.",
      "Test everything without leaving the page — a “Test connection” check, and buttons to send a real test SMS or WhatsApp, and to place a test voice call to a number you control.",
    ],
  },
  {
    version: "0.4.40",
    date: "2026-07-07",
    title: "Backups are download-only",
    changes: [
      "The Super Admin → Backups page now offers Download only — the in-app Restore button has been removed. Download an archive and restore it deliberately if you ever need to.",
    ],
  },
  {
    version: "0.4.39",
    date: "2026-07-07",
    title: "Hourly backups + clearer backup files",
    changes: [
      "Database backups now run automatically every hour, capturing only what changed since the last one — and skip entirely when nothing changed, so your Drive isn’t filled with empty files. A full backup still runs weekly.",
      "Backup files now carry a clear, readable date and time and are labelled as database backups (e.g. “derma-database-incremental-2026-07-07_16-20-11.json.gz”) — ready for code backups to sit alongside them.",
    ],
  },
  {
    version: "0.4.38",
    date: "2026-07-07",
    title: "Backups resilient to pending updates",
    changes: [
      "Fixed backups failing with a “partial archive — 1 table failed to dump” after a recent update. A backup no longer breaks when the app’s code expects a data field the database hasn’t added yet — it backs up whatever the database actually has and records the gap as a warning instead.",
      "This deploy also applies a database update that had shipped without being registered (the personal-mailbox “provider” field), so full clean backups — and the personal-mailbox backend — are healthy again.",
    ],
  },
  {
    version: "0.4.37",
    date: "2026-07-07",
    title: "Connect your Gmail inbox in one click",
    changes: [
      "Settings → Mail now has a one-click “Connect Gmail” that uses your Google sign-in — no app password to generate. Manual IMAP/SMTP is still there for any other provider (Outlook, iCloud, etc.).",
      "A Google-connected inbox sends and receives through the same Conversations view, and stays fully isolated to you — only you see it, never other operators or admins.",
      "Setup (admins, one-time): one-click Gmail needs the Gmail scope enabled on your Google OAuth app and the app set to “Internal” for your Workspace. Until that’s done, the app-password method still works.",
    ],
  },
  {
    version: "0.4.36",
    date: "2026-07-07",
    title: "Personal Mail, Calendar & Tasks tabs",
    changes: [
      "Your personal settings now have separate Mail, Calendar and Tasks tabs (previously one combined “Email & calendar” tab) — each is the home for that personal connection.",
      "Calendar and Tasks still share one Google connection: connect once from either tab and both are granted; after connecting you land back on the Calendar tab.",
      "Groundwork for one-click “Connect Gmail” for your personal inbox (coming next). Your personal mailbox stays fully isolated to you in Conversations — only you see it, never other operators or admins — however it's connected.",
    ],
  },
  {
    version: "0.4.35",
    date: "2026-07-07",
    title: "Follow-up hardening",
    changes: [
      "The recent-activity notifications drawer no longer shows store order events to team members who don't have commerce access.",
      "Tightened a few endpoints that could return a server error on odd input — a click-tracking link on installs with no public URL set, and a campaign recipients list opened at an out-of-range page number.",
      "Duplicating a landing page whose “-copy” name is already taken now shows a clear message instead of a server error.",
      "Manually enrolling contacts into an automation now reports the true number enrolled — a contact who already finished that automation is no longer counted as newly enrolled.",
      "Longer landing-form messages (up to 4,000 characters) are stored in full instead of being quietly trimmed.",
      "Hardened the login gate so a future public route can't be accidentally exposed by a shared URL prefix.",
    ],
  },
  {
    version: "0.4.34",
    date: "2026-07-07",
    title: "Security & reliability hardening",
    changes: [
      "Security: the automation Test-run preview now sanitizes personalized content, so a contact's own details (name, company) can never run code in your browser.",
      "Security: Lead Finder enrichment refuses to fetch internal or private network addresses, closing a server-side request risk when scanning a prospect's website.",
      "Security: customer and segment CSV exports neutralize spreadsheet formula injection, so a crafted value in a name can't execute when the file is opened in Excel or Sheets.",
      "Fixed a rare automation case where adding a step to a running flow that has two “wait, then end” branches could deliver the new step to the wrong contacts.",
      "Data restore now stops if its automatic pre-restore safety snapshot can't be taken (e.g. Drive is unavailable), so your current data always stays recoverable — you can override explicitly if you really mean to.",
      "A one-off database hiccup at the very start of a store sync no longer holds the sync lock and blocks every sync for up to 30 minutes.",
      "One-click email unsubscribe is more reliable after big sends — it's no longer throttled by mailbox providers' shared servers, so opt-outs always register.",
      "Landing-page form submissions can no longer fail (and prompt a duplicate) if the final audit-log write hiccups after the lead is already saved.",
    ],
  },
  {
    version: "0.4.33",
    date: "2026-07-07",
    title: "Add steps to a running automation",
    changes: [
      "Fixed: you can now genuinely add new steps to an automation that has contacts moving through it. The canvas invited it, but saving was being rejected — appending a step to the end now works and safely extends the journey for people already in the flow. Reordering or removing existing steps stays blocked while contacts are mid-flow.",
      "Canvas polish: the mid-flow notice reads more clearly, and “Tidy” no longer marks the canvas as unsaved when nothing actually moved.",
    ],
  },
  {
    version: "0.4.32",
    date: "2026-07-07",
    title: "A redesigned automation canvas",
    changes: [
      "The automation builder canvas is redesigned: each step has its own colour and icon, so triggers, messages, waits, conditions, tags and A/B splits are recognisable at a glance — with hover and selection states, and a warning marker on any step that needs attention.",
      "Connections now have arrowheads and follow their branch colour — green for Yes/A, red for No/B — so flow direction and each branch read clearly.",
      "New “Tidy” button auto-arranges the whole flow into a clean top-down layout in one click.",
      "Adding a step drops it right below the selected step and connects it automatically, instead of stacking new steps in the middle of the canvas.",
      "When contacts are currently moving through an automation, the canvas shows a notice and protects existing steps from removal (you can still add new ones) — matching what the server allows.",
      "The canvas controls and minimap now match the app's light/dark theme.",
    ],
  },
  {
    version: "0.4.31",
    date: "2026-07-07",
    title: "Email personalization + live preview",
    changes: [
      "Personalize emails with a click: while editing any text block, use the new “Insert field” dropdown to drop in a contact's first name, last name, company/clinic, email, city or country — filled in per recipient when the campaign sends.",
      "Add a fallback for when a field is blank — e.g. “Hi {first_name|there}” shows “there” for contacts with no first name on file.",
      "New Preview button: see the finished email with sample details filled in, switch between desktop and mobile widths, and check it on a light or dark background before you send.",
      "Personalization now covers more fields (first / last / full name, company, email, city, country) across both campaigns and automations.",
    ],
  },
  {
    version: "0.4.30",
    date: "2026-07-07",
    title: "Stability & correctness fixes",
    changes: [
      "Fixed: a fractional “decide after … hours” on a campaign A/B test could stall all campaign sending — the field now only accepts whole numbers, and the sender is hardened against bad values.",
      "Fixed: editing an automation on the Sequence tab after adding an A/B split could send contacts down the wrong branch.",
      "Unsubscribe is sturdier — the opt-out is recorded first so it can never be half-applied, and a malformed unsubscribe link now shows a friendly message instead of an error page.",
      "The email and landing designers no longer get stuck on “Loading…” if a saved design can't be opened — they fall back to a blank canvas.",
      "Backups now re-capture edits to existing rows (e.g. a message going sent → failed, or a notification marked read) in daily incrementals, not just weekly full backups.",
      "Landing forms record marketing consent only when the visitor actually ticks a consent box.",
      "Managers can now perform the customer actions (owner, samples, training, profile, segment-from-tag) that were unintentionally limited to admins and sales.",
    ],
  },
  {
    version: "0.4.29",
    date: "2026-07-07",
    title: "A professional email designer (MJML)",
    changes: [
      "The email designer is rebuilt on MJML — the same engine professional email tools use. Designs now render reliably across inboxes, Outlook included: columns stack neatly on mobile, buttons stay “bulletproof”, and the layout holds together where hand-built HTML usually breaks.",
      "A richer palette out of the box — sections and multi-column layouts, text, images, buttons, dividers, spacers and social icons — that you drag in and style visually.",
      "New emails open on a ready-made starter layout instead of a blank page, and your design is saved so you can re-open and keep editing exactly where you left off.",
      "Every email carries the light/dark hint that Apple Mail and Outlook.com read, so it looks right in dark mode.",
      "Existing campaigns still open in the new editor — older designs are imported so you can rebuild them; saving replaces the body with clean, inbox-safe HTML.",
    ],
  },
  {
    version: "0.4.28",
    date: "2026-07-07",
    title: "Designers that match the app — and dark mode",
    changes: [
      "The email and landing-page designers now wear the app's own look instead of the generic editor grey — matching panels, block palette, buttons, menus and inputs, with clearer, tidier controls throughout.",
      "Both designers now follow your light/dark theme, so the editor no longer shows bright panels sitting inside a dark app.",
      "“Save as template” in the email designer opens a proper in-app dialog to name and save the design, instead of the browser's plain pop-up box.",
    ],
  },
  {
    version: "0.4.27",
    date: "2026-07-07",
    title: "Landing pages",
    changes: [
      "New Landing pages section (Marketing): build a page with a full drag-and-drop editor, publish it to a public URL (yourdomain/p/your-slug), and capture leads straight into your contacts. Enable it in Super Admin → Plugins.",
      "Start from a template — hero + form, product promo, or event/webinar — or from a blank canvas, then edit everything visually. Drop in a ready-made “Lead form” block, and upload images (stored in file storage when connected, otherwise inline).",
      "Every form submission creates or updates the contact (filling in blanks without overwriting what you already know), records the marketing consent with its exact wording, timestamp and source, tags the lead, and notifies the team. A matching “tag added” automation (e.g. a welcome series) picks them up automatically.",
      "Each page tracks its views, leads and conversion rate, and lists every submission with its consent status — click through to the contact.",
      "Forms are protected out of the box: a hidden honeypot, per-IP and per-page rate limits, and optional Cloudflare Turnstile (when it's configured for login) — so published forms resist spam and bots.",
      "SEO settings per page (title, description, social image) and a live preview. Publish/unpublish any time; deleting a page keeps the leads it already captured.",
    ],
  },
  {
    version: "0.4.26",
    date: "2026-07-07",
    title: "Drop in any image for logo & avatar",
    changes: [
      "White-label uploads (logo, favicon and Kaisha's avatar) now accept a full-size photo of any dimensions — the image is resized down in your browser to the right size before saving, so you no longer have to shrink or compress it first. The avatar and favicon are cropped square automatically.",
    ],
  },
  {
    version: "0.4.25",
    date: "2026-07-07",
    title: "Control MCP access by user level",
    changes: [
      "Super Admin → Roles now controls which user levels can connect a personal MCP key (AI clients like Claude) to the workspace. By default only Super Admins and Managers can; flip any level on or off. Turning a level off immediately blocks its members' personal keys.",
      "The workspace-wide MCP key (Settings → API) is unaffected — it always has full access — and read-only mode still lives in Settings → Account.",
      "If your user level isn't allowed to connect MCP, Settings → Account now tells you, so a key that won't connect is never a mystery.",
    ],
  },
  {
    version: "0.4.24",
    date: "2026-07-07",
    title: "Automations that measure, test & branch",
    changes: [
      "Automations now advance every 5 minutes, not once a day — so a “wait 2 hours” actually means 2 hours, and a contact who gets a trigger tag (like a new lead) is enrolled within minutes instead of waiting until the small hours.",
      "Set a conversion goal on any automation (e.g. “placed an order”): contacts who meet it exit as a conversion and stop receiving messages, and each automation shows its conversion rate. Goals can be changed any time, even while people are mid-flow.",
      "See how each step is performing right on the canvas — live counts of sent, awaiting approval, failed, skipped, and how many contacts are sitting at each step — plus an enrolled / active / completed / converted funnel across the top.",
      "New A/B split step: randomly send a set percentage of contacts down one path and the rest down another, to compare approaches. Each contact is assigned once, consistently, and the canvas shows how many went each way.",
      "Test run any automation against a real contact: step through exactly what would happen — which branch they take, what each email would say, where they’d wait — with nothing actually sent, tagged or scheduled.",
      "Start from a template: a Templates gallery with ready-made flows (welcome new leads, reorder reminder, win-back lapsed, post-first-order check-in, VIP thank-you) that open ready to review.",
      "“Send test to me” on any message step in the canvas mails you that step's content so you can proof it.",
    ],
  },
  {
    version: "0.4.23",
    date: "2026-07-07",
    title: "Campaign reports, A/B subjects & resends",
    changes: [
      "Every sent email campaign now has a real report: open rate (with the Apple-Mail caveat), click rate, click-to-open, unsubscribes, a per-link click table, and per-recipient engagement — filter the recipient list by opened / clicked / didn't open, and each row shows when they engaged.",
      "A/B test your subject lines: enable the test in the composer, write subject B, pick the sample size (5–50%), the winning metric (opens or clicks) and the decision window — a sample gets A or B, and after the window the better subject goes to everyone else automatically. The campaign page shows both variants' performance and the winner. Audiences under 8 people skip the test (too small to mean anything).",
      "Resend to non-openers: one click on a finished email campaign drafts a fresh send to everyone who didn't open or click (unsubscribers excluded) — typically worth ~10% more opens. The composer nudges you to change the subject and leave ~3 days after the original.",
      "Duplicate any campaign — the composer opens prefilled with its channel, audience, subject and body.",
      "Campaign cards on the list now show open % and click % for sent email campaigns.",
      "Kaisha now ships with her portrait built in — no upload needed. White-label workspaces can still replace it in Super Admin → White-label.",
    ],
  },
  {
    version: "0.4.22",
    date: "2026-07-06",
    title: "Email campaigns: opens, clicks & one-click unsubscribe",
    changes: [
      "Campaign emails are now tracked: an invisible pixel records opens and every link is measured through a signed redirect — so you can finally see who engaged with a broadcast, not just who it was sent to. (Opens are inflated a little by Apple Mail's privacy pre-loading; clicks are the reliable number.)",
      "Every campaign email now carries the one-click unsubscribe that Gmail, Yahoo and Outlook require of bulk senders (RFC 8058) — recipients can opt out straight from the mailbox header — plus an unsubscribe footer link to a branded confirm page.",
      "Unsubscribing adds a channel-scoped “Unsubscribed: email” tag on the contact: future campaign and automation emails skip them automatically, while SMS/WhatsApp stay reachable. The opt-out is recorded with a note on the contact and an audit entry. Omnisend is never touched.",
      "Tracking links are tamper-proof (each is signed for its exact destination, so the redirect can't be abused) and the unsubscribe page never acts on a bare visit — only the explicit button or the mailbox's one-click POST unsubscribes, so scanner prefetches can't opt people out.",
      "The campaign timeline copy stored in the inbox stays clean — tracking is added only to what's actually sent.",
    ],
  },
  {
    version: "0.4.21",
    date: "2026-07-06",
    title: "The app tells you when it's been updated",
    changes: [
      "Open tabs now notice when a new version has been deployed — within a few minutes (or the moment you return to the tab) a quiet prompt appears with the new version number, a one-click Refresh, and a link to What's new. No more running yesterday's build all day without knowing.",
    ],
  },
  {
    version: "0.4.20",
    date: "2026-07-06",
    title: "Backups fixed & hardened",
    changes: [
      "Fixed the full backup that failed on large mailboxes — tables are now exported in bounded pages instead of one giant query, so the ~84 MB of stored email bodies no longer sinks the run. Backups work again.",
      "A single problem table no longer cancels the whole backup: the rest of the archive still uploads, the run is flagged with exactly which tables are missing, and every admin gets a notification (plus an entry in Super Admin → Errors) the moment any backup fails — no more silent gaps.",
      "Every archive now carries a checksum that is re-verified before a restore or download — a corrupted file on Drive is refused instead of being upserted into the live database.",
      "Restore now shows a preview first: which archives will replay (the full + its incrementals) and how many rows per table, before you type RESTORE.",
      "Download any archive from Super Admin → Backups to keep offline copies outside Google Drive.",
      "Old archives are pruned automatically — the last 4 weekly fulls (and their incrementals) are kept, so the Drive folder stops growing forever.",
      "This “What's new” page now shows real release history — one entry per release instead of everything stacked under a single date. (Past releases were reconstructed from the git record.)",
    ],
  },
  {
    version: "0.4.19",
    date: "2026-07-06",
    title: "Pick your own font & text size",
    changes: [
      "Your account menu → Quick settings → Appearance now lets you choose the app font (Montserrat, Inter or System) and the text size (Small / Default / Large), alongside the light/dark theme and comfortable/compact density that were already there. Changes apply instantly and are saved to your account.",
    ],
  },
  {
    version: "0.4.18",
    date: "2026-07-06",
    title: "White-label the workspace",
    changes: [
      "White-label the whole workspace in Super Admin → White-label: set your product name, logo, favicon, accent colour, and the AI copilot's name and avatar — they replace the Derma defaults across the app, the login screen and the browser tab. (Your custom domain still lives in Project settings → Domain.)",
      "The AI copilot's name is now yours to set — rename “Kaisha” to anything, and it updates across the chat and sidebar.",
      "The app now uses the Montserrat typeface.",
    ],
  },
  {
    version: "0.4.17",
    date: "2026-07-06",
    title: "Kaisha gets her face",
    changes: [
      "Kaisha shows her avatar photo wherever she appears — the chat welcome, every reply, and the sidebar — uploaded in Super Admin → White-label, with a gradient-spark fallback until you set one.",
    ],
  },
  {
    version: "0.4.16",
    date: "2026-07-06",
    title: "Sign in with Google",
    changes: [
      "Sign in with Google is now on the login screen — but only once an admin has set up and verified the Google app (Super Admin → Google). It signs in existing users only, matched by their Google-verified email (no self-serve accounts), and still respects two-factor: an enrolled user enters their authenticator code as usual. Add the new sign-in redirect URI (shown on the Google page) to your Google OAuth client.",
    ],
  },
  {
    version: "0.4.15",
    date: "2026-07-06",
    title: "Feedback screenshots to file storage",
    changes: [
      "Feedback screenshots now go to file storage (Vercel Blob) when it's configured, instead of being saved inline in the database — so reports stay lightweight and the feedback table lean. If Blob isn't set up, screenshots still attach inline exactly as before.",
    ],
  },
  {
    version: "0.4.14",
    date: "2026-07-06",
    title: "Test & reuse email designs",
    changes: [
      "The campaign email designer gains two actions: “Send test” mails the current design to your own inbox (it saves first, so you see exactly what recipients will), and managers can “Save as template” to reuse a design across future campaigns.",
    ],
  },
  {
    version: "0.4.13",
    date: "2026-07-06",
    title: "Faster deep-dive analytics",
    changes: [
      "The deep-dive analytics histograms (order cadence and order value) now bin inside the database and return just the bars, instead of pulling every order gap / customer into memory — so the page stays fast and can’t run out of memory on a large store. Also added automated database-backed tests covering these queries and the local-timezone period bucketing.",
    ],
  },
  {
    version: "0.4.12",
    date: "2026-07-06",
    title: "“Today” means your local day",
    changes: [
      "“Today” now means your local day, not UTC. Task badges, “due today”/“completed today” counts, the My Day timing labels, the daily task-reminder digest, the automation calendar and the website daily chart all use the store’s timezone (Europe/London) — so a task due at 11pm no longer slips into the wrong day on the live site.",
    ],
  },
  {
    version: "0.4.11",
    date: "2026-07-06",
    title: "Feedback triage board",
    changes: [
      "Super Admin → Feedback is now a real triage board: filter by status, type and priority, search across text/reporter/page, and see an open/in-progress/done count at a glance (open items show by default). Each report gets an admin-note field to record what you did — and when you mark a report Done or Dismissed, the person who sent it gets a notification with your note, so the loop closes.",
    ],
  },
  {
    version: "0.4.10",
    date: "2026-07-06",
    title: "Google, unified & verified",
    changes: [
      "Super Admin → Google is now one home for every Google connection — the OAuth app (Calendar & Tasks) plus Google Analytics, Drive backups and Lead Finder — each with a live status light. And the per-user “Connect Google” button now appears only once an admin has set up the OAuth app AND it’s verified to actually work (a real check against Google), instead of the moment credentials are pasted: Save now verifies automatically, with a “Test connection” button to re-check. The Super Admin overview also now lists Google, Roles & access, Errors and Feedback.",
    ],
  },
  {
    version: "0.4.9",
    date: "2026-07-06",
    title: "Clearer revenue trend",
    changes: [
      "The “Revenue & orders” trend on Store Pulse is now two lines instead of revenue bars with an orders line — the two trends are easier to compare at a glance, and each keeps its own scale (revenue in money on the left, order count on the right).",
    ],
  },
  {
    version: "0.4.8",
    date: "2026-07-06",
    title: "Feedback that explains itself",
    changes: [
      "Send feedback now captures the full context automatically — the exact page URL, browser window size, app build, theme, timezone and platform — alongside the screenshot and console logs, so admins can reproduce and act on a report without asking follow-up questions. The feedback box shows you exactly what's attached, and Super Admin → Feedback surfaces it all on each report.",
    ],
  },
  {
    version: "0.4.7",
    date: "2026-07-06",
    title: "Visual email designer",
    changes: [
      "Design campaign emails visually — open a draft email campaign and click “Design email” for a full-screen drag-and-drop builder (text, images, buttons, columns and more). Save writes the designed HTML back to the campaign, and that’s exactly what sends; personalisation tokens like {name} still work. The editor takes over the whole screen (no sidebar) so you have room to work, and the campaign page shows a live preview of the finished email.",
    ],
  },
  {
    version: "0.4.6",
    date: "2026-07-06",
    title: "Analytics in local time",
    changes: [
      "Analytics now count every period (day, week and month) by the store’s timezone (Europe/London) instead of UTC — so an order placed late in the evening is attributed to the correct local day and month across the Overview, deep-dive, cohorts, per-product and per-company trends, and deal charts. Totals are unchanged; a few figures right on a month/week boundary may shift by one order versus before.",
    ],
  },
  {
    version: "0.4.5",
    date: "2026-07-06",
    title: "Whole-app debug pass",
    changes: [
      "Whole-app debug pass — fixes from a full review: the Analytics deep-dive page no longer risks failing to load on very large stores (the order-cadence and order-value charts now handle unlimited history); the AI Overview narrative and global product search now respect the “Store & analytics” permission (they were reachable by roles without store access); “Loyal Customers” accounts are correctly treated as VIP in the sales opportunity prompts again; and the new-customer, brand and region charts no longer show a stray or duplicated bucket.",
      "More reliable automations & sync: an interrupted automation send is now recovered and marked instead of being left silently un-sent; a WooCommerce sync can’t run twice at once across servers (avoids doubled API calls and rate-limiting); calendar edits made while a sync is running always reach Google; and the daily auto-task run no longer stops on a single bad row.",
      "Security & polish: the inbound webhook secret (Twilio/Telegram/voice) is now masked in Settings like every other secret; the “Live” view moved into the Analytics section of the sidebar; and the agenda’s “Today” marker updates correctly if the page is left open past midnight.",
    ],
  },
  {
    version: "0.4.4",
    date: "2026-07-06",
    title: "Confirm before critical saves",
    changes: [
      "Saving a critical change now asks you to confirm first — connecting a connector, enabling write to Omnisend, turning a plugin on/off, the workspace two-factor policy, Roles & access, MCP write access and your custom domain — so nothing important changes by accident.",
    ],
  },
  {
    version: "0.4.3",
    date: "2026-07-06",
    title: "Serve from your own domain",
    changes: [
      "New Settings → Domain: point your own domain (a CNAME) at the CRM, and your storefront scripts, all tracking and the WordPress plugin download serve from it — the default project domain never appears on your site.",
    ],
  },
  {
    version: "0.4.2",
    date: "2026-07-06",
    title: "Company links always resolve",
    changes: [
      "Fixed company pages that showed “no company found” when opened from a link — company names with spaces (e.g. “Beauty and Aesthetics by Bonnie Ltd”) now resolve, and matching is case-insensitive so a differently-capitalised link still works.",
    ],
  },
  {
    version: "0.4.1",
    date: "2026-07-06",
    title: "Self-updating plugin + online pill",
    changes: [
      "The WordPress plugin now updates itself — when a newer build ships, your site shows a one-click update on its own Plugins screen, no re-download needed.",
      "Contacts show an “Online now” pill the moment that person is browsing your store, so you can reach out while they’re there.",
    ],
  },
  {
    version: "0.4.0",
    date: "2026-07-06",
    title: "Live view",
    changes: [
      "New “Live” view (in the CRM section): see who’s on your store right now and what page they’re viewing, refreshed live — logged-in shoppers are matched to their CRM contact so you can click straight through. Powered by a heartbeat from the tracking plugin (needs on-site tracking enabled).",
    ],
  },
];
