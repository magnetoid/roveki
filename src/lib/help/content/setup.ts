/**
 * "Connect and set up" — getting data in, and getting the team in.
 *
 * The non-obvious details here are the point: read-only API keys, the store
 * plugin's pairing window, "configured" not meaning "enabled", and the fact that
 * a first import can exceed the serverless time limit. None of these can be
 * worked out by clicking around, and each has cost someone an afternoon.
 */
import { type HelpSection, p, h, ul, steps, note, tip, warn, safe, table, go } from "../types";

export const SECTION_SETUP: HelpSection = {
  id: "setup",
  title: "Connect and set up",
  summary: "Getting your store, your channels and your team connected.",
  icon: "RiPlugLine",
  articles: [
    {
      slug: "connect-your-store",
      title: "Connect your WooCommerce store",
      summary: "Read-only keys, the first import, and how to check it worked.",
      keywords: ["woocommerce", "connect", "store", "api", "keys", "setup", "sync", "shop"],
      gates: [{ kind: "role", min: "admin" }],
      // No `routes` claim: this is a one-off setup story, and the two pages it
      // walks through are each a better "?" answer for something else — the
      // connectors hub for adding any service, Data for the sync that follows.
      related: ["sync-and-recompute", "install-the-store-plugin"],
      body: [
        p("Everything else depends on this. It takes about ten minutes, most of which is the shop generating keys."),
        h("keys", "Generate read-only keys"),
        steps(
          { do: "In WordPress, go to **WooCommerce → Settings → Advanced → REST API** and add a key." },
          {
            do: "Set Permissions to **Read**.",
            then: "Not Read/Write. This app never needs to write, and a read-only key means it *cannot* even if something goes wrong.",
          },
          { do: "Copy the consumer key and secret — the secret is shown once." },
          { do: "Paste both, plus your store URL, into the WooCommerce connector.", at: "/settings/connectors" },
          { do: "Press **Test** and check the light goes green." },
        ),
        safe(
          "Read-only is not just a setting here",
          "Even given a read/write key, this app could not use it: the code that talks to WooCommerce contains no write requests at all, and an automated check fails the build if anyone adds one. The Read permission is a second lock on a door that has no handle.",
        ),
        h("first-import", "The first import"),
        steps(
          { do: "Go to Data and press **Full sync + rebuild**.", at: "/settings/data" },
          { do: "Leave it running. The first import is by far the largest — it fetches your whole order history and then computes everything from it." },
          { do: "When it finishes, open Store Pulse and compare the totals against your shop.", at: "/" },
        ),
        warn(
          "A very large history can outrun the time limit",
          "Syncs run on a server with a hard time limit, and a shop with years of orders can exceed it. If a run keeps stopping partway, it isn't broken — it needs to be run from a machine instead, with `pnpm backfill`. A run stuck for more than two hours is marked failed automatically so it doesn't block the next one.",
        ),
        h("check", "How to know it worked"),
        ul(
          "**Store Pulse totals match your shop** for the same period. If they don't, check the VAT basis before anything else — see [what \"revenue\" means](/help/reference/what-revenue-means).",
          "**Contacts has people in it**, with spend and order counts.",
          "**Data shows a recent successful run** with a sensible order count.",
        ),
        tip(
          "Set your history window deliberately",
          "Data lets you choose how far back to import. More history means better predictions and cohorts; it also means a longer first import. Changing it later re-imports and rebuilds everything, so it is worth thinking about once rather than adjusting repeatedly.",
        ),
      ],
    },
    {
      slug: "install-the-store-plugin",
      title: "Install and pair the store plugin",
      summary: "What the plugin adds beyond the API, and the one-time pairing step.",
      keywords: ["plugin", "wordpress", "install", "pair", "webhook", "push", "instant", "zip"],
      gates: [{ kind: "role", min: "admin" }],
      related: ["connect-your-store", "what-the-app-will-never-do"],
      body: [
        p(
          "The API connection alone works, but it pulls on a schedule. The plugin makes your shop tell this app the moment something happens, so a new order appears in seconds rather than at the next sync.",
        ),
        h("what-it-adds", "What it adds"),
        ul(
          "**Instant orders and registrations** — the shop pushes a signal, the app fetches that exact record.",
          "**On-site tracking and popups**, if you use them.",
          "**The live chat widget**, if you use it.",
          "**Quotes becoming real orders** — this is the only route by which anything here can create an order, and it needs the plugin.",
        ),
        h("install", "Install it"),
        steps(
          { do: "Set the live-chat site key first — the download is pre-configured with it.", at: "/settings/connectors" },
          { do: "Download the plugin zip from the WordPress connector card." },
          { do: "In WordPress, **Plugins → Add New → Upload**, then activate it." },
          { do: "Open its settings page once, so it can check in." },
          { do: "Back here, press **Pair plugin**.", then: "That opens a short window — about ten minutes — during which the plugin's first check-in establishes a shared secret." },
        ),
        note(
          "The pairing window closes as soon as it is used",
          "The secret is minted once and the window shuts in the same instant, so two overlapping handshakes cannot both succeed. If pairing fails, open the window again — it is designed to be repeated rather than debugged.",
        ),
        warn(
          "“Test connection” does not call your site",
          "This app cannot reach into your WordPress. A healthy result means the plugin has checked in within the last twenty minutes — a presence check, not a probe. If your site is down, this will keep saying healthy until that window lapses.",
        ),
        h("versions", "Keep it up to date"),
        p(
          "Three features have hard version floors. Creating an order from a quote needs **1.10.0 or later**. A quote carrying a delivery charge needs **1.11.0 or later** — an older plugin silently ignores the delivery line, which would charge the customer for goods only, so the app refuses rather than undercharging you. Asking the shop what a quote really costs, rather than estimating it here, needs **1.12.0 or later**.",
        ),
        note(
          "Why the app asks your shop for the price",
          "The CRM can't evaluate your coupons or your tax rules, so its own total is wrong in both directions. Where the plugin is new enough it asks WooCommerce to price the lines using the same maths the real order will use. That question creates nothing — the shop prices a basket and empties it again — which is why it works even with store writing switched off.",
        ),
      ],
    },
    {
      slug: "sync-and-recompute",
      title: "How data arrives, and when the numbers refresh",
      summary: "The difference between syncing and recomputing, and why a figure might lag.",
      keywords: ["sync", "recompute", "refresh", "stale", "update", "rebuild", "data", "lag"],
      gates: [{ kind: "role", min: "manager" }],
      routes: ["/settings/data"],
      related: ["connect-your-store", "when-something-doesnt-work"],
      body: [
        p("Two separate things happen, and knowing which is which explains most \"why is this number old\" questions."),
        h("two-steps", "Syncing, then computing"),
        table(
          ["Step", "What it does", "How long"],
          [
            ["**Sync**", "Fetches orders, customers and products from your shop into this app", "Seconds to minutes"],
            ["**Recompute**", "Works out spend, grades, predictions, cohorts and segments from what was fetched", "Minutes"],
          ],
        ),
        p(
          "A brand-new order appears in Orders and on the customer's record almost immediately. The *derived* figures — their grade, their predicted next order, which segments they fall into — update on the next recompute.",
        ),
        h("when", "When each runs"),
        ul(
          "**On a push from your shop**, if the plugin is installed — near-instant.",
          "**Nightly**, as a safety net that catches anything missed.",
          "**On demand**, from the Data screen.",
        ),
        h("during", "While a rebuild is running"),
        note(
          "Some screens deliberately read live during a rebuild",
          "A recompute clears a table and refills it. A page that cached its figures mid-rebuild would show an empty chart until the cache expired, so the pages most affected read live instead while one is running. They may be a little slower and the numbers may move as it finishes — that is the rebuild, not a fault.",
        ),
        h("full-vs-quick", "Full rebuild vs quick sync"),
        ul(
          "**Quick sync** — fetch what's new. Use this routinely.",
          "**Full sync + rebuild** — re-fetch and recompute everything. Use after changing your history window, importing costs, or if something looks wrong.",
        ),
        go("/settings/data", "Open Data", "Manager and above"),
      ],
    },
    {
      slug: "connect-a-service",
      title: "The Connectors screen",
      summary: "Every external service in one place — and why “configured” isn't “working”.",
      keywords: ["connectors", "integrations", "services", "api", "connect", "twilio", "stripe", "email"],
      gates: [{ kind: "role", min: "admin" }],
      routes: ["/settings/connectors"],
      related: ["connect-your-store", "turn-features-on-and-off"],
      body: [
        p(
          "Everything this app talks to is configured in one screen, each with its own setup steps, a live test where the service allows one, and a status light.",
        ),
        h("lights", "What the lights mean"),
        table(
          ["Light", "Meaning"],
          [
            ["Grey", "Not configured — nothing entered yet"],
            ["Green", "Configured, and the last test passed (or the service offers no test)"],
            ["Red", "Configured but the last test failed — the credentials are there but something is wrong"],
          ],
        ),
        warn(
          "Configured is not the same as switched on",
          "Several features need **both**: credentials here, and the feature enabled in Super Admin → Plugins. Calls needs Twilio *and* the Calls plugin. Lead Finder needs a Google Places key *and* the plugin. A green light with the feature still missing means the plugin is off.",
        ),
        h("gotchas", "The ones that catch people"),
        ul(
          "**Gmail for sending** needs an app password, not your normal one — which means turning on two-factor first.",
          "**Backups to Google Drive need a Workspace shared drive.** A service account has no personal storage of its own, so a personal Gmail account cannot be used for this at all.",
          "**The login CAPTCHA is all-or-nothing** — it stays off until both of its keys are saved, and clearing either turns it off again.",
          "**Secrets are never shown back to you.** Once saved you see the last few characters only; to change one, paste a new value.",
        ),
        h("writes", "The two write switches"),
        p(
          "Two connectors can send data outward, and both are **off by default**: writing to your store (quotes becoming orders) and writing to Omnisend (tags and lists). Until an admin turns them on, this app only ever reads. See [what the app will never do](/help/reference/what-the-app-will-never-do).",
        ),
        go("/settings/connectors", "Open Connectors", "Admin only"),
      ],
    },
    {
      slug: "import-and-export",
      title: "Import contacts and costs, export everything",
      summary: "Getting data in by CSV, getting it out again, and what unlocks margin.",
      keywords: ["import", "export", "csv", "costs", "margin", "upload", "download", "data"],
      gates: [{ kind: "role", min: "manager" }],
      routes: ["/settings/import"],
      related: ["products-and-margin", "gdpr-and-data-requests"],
      body: [
        h("costs", "Product costs — the highest-value import"),
        p(
          "Until you load what your products cost you, the app can show revenue but not profit. Importing costs turns on margin everywhere: per product, per order, per customer.",
        ),
        steps(
          { do: "Prepare a CSV of product identifiers and unit costs.", at: "/settings/costs" },
          { do: "Upload it and check the coverage percentage.", then: "It tells you what share of your catalogue now has a cost — partial coverage is fine and still useful." },
          { do: "Margin figures appear after the next recompute." },
        ),
        h("contacts", "Importing contacts"),
        p(
          "Bring in people who aren't customers yet — a list from an event, or an existing spreadsheet. They arrive as contacts and are matched to store customers by email if they ever buy.",
        ),
        h("export", "Exporting"),
        ul(
          "Every export is **personal data**, and every one is recorded against whoever ran it.",
          "Exports are **manager and above**, deliberately.",
          "For a single person's data — a subject access request — use the privacy tools in Data rather than a bulk export.",
        ),
        go("/settings/costs", "Import product costs", "Admin only"),
      ],
    },
    {
      slug: "invite-your-team",
      title: "Invite staff and set what they can see",
      summary: "Adding people, choosing a role, and narrowing access further.",
      keywords: ["users", "invite", "team", "staff", "roles", "access", "permissions", "add user"],
      gates: [{ kind: "role", min: "admin" }],
      routes: ["/settings/users"],
      related: ["who-sees-what", "signing-in-and-security"],
      body: [
        steps(
          { do: "Add the person with their work email.", at: "/settings/users" },
          { do: "Choose a role. [Who sees what](/help/start/who-sees-what) explains each one." },
          { do: "If needed, narrow it further in Roles & access.", at: "/admin/roles", then: "You can switch whole menu groups off per role. This only ever takes access away." },
        ),
        note(
          "Changes take effect immediately",
          "A role change, a deactivation, or a forced sign-out applies to sessions that are already open — not at their next login. Someone who leaves loses access the moment you deactivate them.",
        ),
        h("choosing", "Choosing the right role"),
        ul(
          "**Support** — handles conversations, sees analytics read-only. No pipeline, no marketing, no settings.",
          "**Sales** — the full CRM plus marketing. No system configuration.",
          "**CRM** — everything Sales has *except* anything to do with the store: no orders, no revenue, no products. Use it for someone who works with people but shouldn't see the money.",
          "**Manager** — all of the above plus company-wide actions, exports and imports.",
          "**Super Admin** — everything, including settings, integrations and other users.",
        ),
        tip(
          "Start people lower than you think",
          "Access is quick to grant and awkward to claw back once someone has seen something. Support and CRM cover most day-to-day work.",
        ),
      ],
    },
    {
      slug: "signing-in-and-security",
      title: "Signing in, two-factor, and getting signed out",
      summary: "How sessions work, what two-factor does, and why you were logged out.",
      keywords: ["login", "sign in", "password", "2fa", "mfa", "security", "logged out", "session", "reset"],
      related: ["invite-your-team", "when-something-doesnt-work"],
      body: [
        h("signing-in", "Signing in"),
        p(
          "Everything in this app requires a sign-in — there are no anonymous pages except the login screen itself and published landing pages. If your admin has connected Google, you may be able to sign in with it; that only works for accounts that already exist here, and never creates one.",
        ),
        h("two-factor", "Two-factor"),
        ul(
          "Set it up in your account settings with any authenticator app.",
          "**Save your recovery codes.** They are the only way back in if you lose the device.",
          "An admin can make two-factor **required**, in which case you'll be asked to set it up before you can go anywhere else.",
        ),
        h("signed-out", "Why you got signed out"),
        p("Sessions last a long time, so an unexpected sign-out usually means one of these:"),
        ul(
          "An admin **changed your role or deactivated you** — that applies instantly, not at your next login.",
          "You or an admin used **sign out everywhere**.",
          "Your **password was changed**.",
        ),
        h("forgot", "Forgotten password"),
        p(
          "Use the reset link on the sign-in screen. It emails a single-use link that expires. For security the screen says the same thing whether or not the address is registered, so it can't be used to discover who has an account.",
        ),
        go("/settings/account", "Your account settings"),
      ],
    },
  ],
};
