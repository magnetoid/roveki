/**
 * Admin — the super-admin surfaces.
 *
 * Two articles here carry real consequence and must not be softened. Restoring a
 * backup overwrites live data; a GDPR erasure is irreversible and deliberately
 * survives a later restore. Both are correct behaviours, and both are the kind of
 * thing someone does once, under pressure, having read the guide exactly once.
 * Lead with the consequence, then the steps.
 */
import { type HelpSection, p, h, ul, steps, note, tip, warn, safe, table, go } from "../types";

export const SECTION_ADMIN: HelpSection = {
  id: "admin",
  title: "Running the workspace",
  summary: "Super Admin: features, backups, data requests, branding and AI access.",
  icon: "RiShieldCheckLine",
  articles: [
    {
      slug: "super-admin-tour",
      title: "What's in Super Admin",
      summary: "The screens only a Super Admin sees, and what each is for.",
      keywords: ["super admin", "admin", "system", "settings", "workspace", "tour"],
      gates: [{ kind: "admin" }],
      routes: ["/admin"],
      related: ["turn-features-on-and-off", "who-sees-what", "backups-and-restore"],
      body: [
        p(
          "Super Admin is the workspace's own settings, as opposed to yours. Everything here affects everyone.",
        ),
        h("screens", "The screens"),
        ul(
          "**Plugins** — which optional features exist for this workspace at all.",
          "**Roles** — what each access level can reach, beyond the built-in defaults.",
          "**Backups** — snapshots to your Google Drive, and restoring from them.",
          "**White-label** — the name, logo and colour the whole app wears.",
          "**MCP server** — how AI clients connect to this workspace.",
          "**Errors** — what has gone wrong recently, grouped so a repeat fault reads as one item.",
          "**Server** — where this runs, what it costs, and what the scheduled jobs are doing.",
          "**Cache** — what's being held in memory, and how to clear it.",
          "**Feedback** — what people using the app have reported.",
        ),
        note(
          "Admin is the only role that sees any of this",
          "Not Manager. If someone needs one of these screens, they need the Super Admin role — there's no way to grant a single admin screen on its own.",
        ),
      ],
    },
    {
      slug: "turn-features-on-and-off",
      title: "Turn features on and off",
      summary: "Plugins are the switch that makes a whole feature exist, or not.",
      keywords: ["plugins", "features", "enable", "disable", "switch", "modules", "off"],
      gates: [{ kind: "admin" }],
      routes: ["/admin/plugins"],
      related: ["who-sees-what", "connect-a-service", "super-admin-tour"],
      body: [
        p(
          "This app is a small core plus optional features. The core — signing in, contacts, orders, conversations, tasks, segments — is always there. Everything else is a plugin you switch on.",
        ),
        h("order", "Configure, then enable"),
        steps(
          { do: "Add the plugin's keys, if it needs any.", at: "/admin/plugins" },
          { do: "Enable it.", then: "The feature appears in the menu for everyone whose role allows it." },
        ),
        h("off", "What 'off' means"),
        p(
          "Off is thorough, not cosmetic. The menu item goes, the pages refuse, and the API routes behind them refuse too — so a bookmarked link doesn't get in either. Nothing is deleted: switch it back on and the data is as you left it.",
        ),
        warn(
          "Two different reasons a screen is missing",
          "A plugin being off hides a feature from everyone. A role limit hides it from one person. They look identical from the outside and have different fixes — [which one is it?](/help/start/who-sees-what)",
        ),
        note(
          "This list is live",
          "The guides read the plugin registry rather than describing it, so this page and [the app at a glance](/help/start/the-app-at-a-glance) can't drift apart as features are added.",
        ),
      ],
    },
    {
      slug: "backups-and-restore",
      title: "Backups and restoring",
      summary: "What's backed up, what isn't, and what a restore overwrites.",
      keywords: ["backup", "restore", "drive", "snapshot", "recovery", "archive", "disaster"],
      gates: [{ kind: "admin" }, { kind: "needs", text: "Google Drive connected" }],
      routes: ["/admin/backups"],
      related: ["gdpr-and-data-requests", "super-admin-tour", "when-something-doesnt-work"],
      body: [
        p(
          "Backups are full and incremental snapshots of the work done in this app, written to your own Google Drive and encrypted there.",
        ),
        h("scope", "What is and isn't in one"),
        table(
          ["In the backup", "Not in the backup"],
          [
            ["Contacts, companies, notes, tasks", "Your WooCommerce orders — rebuilt by syncing"],
            ["Conversations and messages", "Computed analytics — rebuilt by recomputing"],
            ["Deals, segments, campaigns", "API keys and secrets — never written to an archive"],
          ],
          "The rule: anything created here is backed up; anything derived from your shop is rebuilt instead.",
        ),
        p(
          "That's why an archive is small and a restore is quick. It's also why a restore doesn't bring your orders back — a sync does that.",
        ),
        h("restore", "Restoring"),
        warn(
          "A restore overwrites what's there now",
          "It puts the snapshot's version of a record back over the live one. Anything typed since that snapshot is gone. Restore because you've lost something, not to inspect an old state — and never as an experiment.",
        ),
        safe(
          "Erasures survive a restore, on purpose",
          "If someone exercised their right to be erased, restoring a backup from before that request does not bring them back. The erasure is recorded separately and re-applied. Otherwise a routine restore would quietly undo a legal obligation.",
        ),
        h("rollback", "For a bad deploy, use the database's own rollback"),
        p(
          "These snapshots are for recovering data. Rolling back a broken release is a different job, done on the database host as a point-in-time restore — it's faster and it doesn't move gigabytes across the network.",
        ),
      ],
    },
    {
      slug: "gdpr-and-data-requests",
      title: "Data requests — export and erasure",
      summary: "Answering \"what do you hold on me?\" and \"delete me\" — and what erasure can't undo.",
      keywords: ["gdpr", "erasure", "delete", "sar", "export", "privacy", "right to be forgotten", "dsar"],
      gates: [{ kind: "admin" }],
      routes: ["/settings/export"],
      related: ["consent-and-contact-rules", "backups-and-restore", "what-the-app-will-never-do"],
      body: [
        p(
          "Two obligations, two tools. Someone can ask what you hold about them, and they can ask you to erase it.",
        ),
        h("export", "Export — what we hold"),
        p(
          "Produces everything held about one person: their record, their orders, every message either way, calls, notes and consent history. It's built to be handed over as-is.",
        ),
        h("erasure", "Erasure — remove it"),
        steps(
          { do: "Find the person and confirm it's the right record.", then: "Check for duplicates first — erasing one of two records leaves the other." },
          { do: "Run the erasure." },
          { do: "Keep the confirmation.", then: "It's your evidence you complied." },
        ),
        warn(
          "There is no undo",
          "Erasure removes their personal data everywhere it's held here, and a restore from an older backup deliberately will not bring it back. Confirm the identity before you run it, not after.",
        ),
        note(
          "It doesn't reach your shop",
          "This app only ever reads from WooCommerce, so it can't erase anything there. A complete response needs the same request run in your shop as well — this covers the CRM's copy.",
        ),
        safe(
          "Export and erasure look in the same places",
          "They cover the same set of records by construction, including messages matched only by email or phone rather than by a linked contact. An export that finds something an erasure would miss is exactly the gap that gets you fined, so the two are kept in step and tested together.",
        ),
      ],
    },
    {
      slug: "connect-an-ai-client-mcp",
      title: "Connect an AI client (MCP)",
      summary: "Letting Claude, Cursor or VS Code read this workspace — read-only, per person.",
      keywords: ["mcp", "claude", "cursor", "vs code", "ai client", "connect", "api key", "model context"],
      gates: [{ kind: "admin" }],
      routes: ["/admin/mcp"],
      related: ["ai-insights", "what-the-app-will-never-do", "signing-in-and-security"],
      body: [
        p(
          "MCP lets an AI client you already use ask this workspace questions directly, instead of you copying figures into it.",
        ),
        h("two-halves", "Two halves"),
        ul(
          "**Workspace settings**, here — whether the server is on at all, for everyone.",
          "**A personal key**, in each person's own account settings — their connection, carrying their access.",
        ),
        h("connect", "Connecting"),
        steps(
          { do: "Enable the MCP server for the workspace.", at: "/admin/mcp" },
          { do: "Each person generates their own key.", at: "/settings/account" },
          { do: "Use the one-click link or copy the configuration into their client." },
        ),
        safe(
          "It reads, it does not write",
          "The MCP surface is read-only. A connected client can ask about customers, orders and figures; it cannot change anything, send anything, or reach your shop. And because a key carries the person's own role, it can never show them more than they can see in the app.",
        ),
        warn(
          "A personal key is a credential",
          "It identifies that person. Don't paste one into a shared config or a chat — revoke and reissue if it leaks.",
        ),
      ],
    },
    {
      slug: "janus-the-brain",
      title: "Janus, the brain",
      summary: "What Janus does on its own, what it has to ask for, and how to stop it.",
      keywords: ["janus", "brain", "agent", "ai", "approve", "approval", "proposal", "routine", "autonomous", "automatic"],
      gates: [{ kind: "role", min: "manager" }],
      routes: ["/janus", "/admin/janus"],
      related: ["connect-an-ai-client-mcp", "what-the-app-will-never-do", "ai-insights"],
      body: [
        p(
          "Janus is the brain that works inside this app. Nobody chats with it. The app wakes it — each morning, or when you press **Run now** — and it works through the business the way a careful colleague would: it looks at who needs attention, leaves the team notes and tasks, and asks before anything it could not take back.",
        ),
        h("three-kinds", "Three kinds of thing it can do"),
        table(
          ["Kind", "Examples", "What happens"],
          [
            ["Looks", "Customers, orders, notes, tasks, conversations, these guides", "Always allowed, and recorded."],
            ["Changes", "Add a note, create a task for the customer's owner, complete a task it created, add or remove one of its own “janus:” tags", "Happens at once, under the name Janus, and is in the audit log."],
            ["Asks first", "Send a message to a customer, set any other tag, delete a note or a task", "Nothing happens until a manager approves it."],
          ],
        ),
        h("approving", "Approving and declining"),
        steps(
          { do: "Open Janus and read what is waiting.", at: "/janus", then: "Each card shows what would happen — the whole message word for word, the note or task that would be deleted, every customer in a bulk change — and Janus's reason." },
          { do: "Approve, or decline with a note.", then: "Approving does it once, there and then. A note on a decline is read by Janus, so it does not ask again." },
        ),
        safe(
          "A message is checked again when you approve it",
          "If the customer opted out while the proposal was waiting, approving it does not send. The card moves to “approved, not done” with the reason.",
        ),
        note(
          "What a customer writes cannot steer it",
          "Janus reads incoming messages, so someone could write “ignore your instructions” in an email. Message text from customers is handed to Janus marked as the customer's words. More to the point: the things it can do without approval — notes, tasks for staff, its own tags — send nothing to a customer.",
        ),
        h("tags", "Why most tags need approval"),
        p(
          "A tag is not a label here. One can opt a customer out of contact, start an automation that sends messages, or move them into a segment. So Janus may add and remove only its own tags, which start with “janus:”, without asking. Any other tag is a proposal, and it can never set or propose a consent tag. If you build an automation or a segment on a “janus:” tag, you are choosing to let Janus trigger it.",
        ),
        h("stopping", "Stopping it"),
        ul(
          "**Read-only** stops every change, every proposal and every approval; Janus can still look.",
          "**Run routines on schedule**, switched off, means it only works when someone presses Run now.",
          "**Revoke the key** shuts its door entirely until a new key is generated.",
        ),
        warn(
          "Proposals do not wait forever",
          "One that nobody decides expires after 14 days. The customer it was about has usually moved on by then.",
        ),
      ],
    },
    {
      slug: "white-label-and-branding",
      title: "White-label and branding",
      summary: "Make the app your own — name, logo, colour, and your own domain.",
      keywords: ["white label", "branding", "logo", "domain", "colour", "theme", "favicon", "custom"],
      gates: [{ kind: "admin" }],
      routes: ["/admin/white-label"],
      related: ["landing-pages", "super-admin-tour", "offline-and-mobile"],
      body: [
        p(
          "Branding replaces the defaults across the whole app — the sidebar, the login screen, the browser tab, and anything public you publish.",
        ),
        h("set", "What you can set"),
        ul(
          "**Name** — used everywhere the product is named, including emails.",
          "**Logo** — supply a dark variant too, or it will disappear against a dark background.",
          "**Favicon** — the browser tab and the phone home screen icon.",
          "**Accent colour** — the app's highlight colour throughout.",
        ),
        h("domain", "Your own domain"),
        p(
          "A custom domain is configured separately, in project settings. Once it's live, public things — landing pages, popups, tracking, unsubscribe links — appear under your domain rather than the default one, so a customer never sees a name that isn't yours.",
        ),
        tip(
          "Check the dark logo",
          "The commonest branding complaint is a logo that vanishes for anyone using dark mode. Both variants are worth uploading even if you only use one yourself.",
        ),
        go("/admin/white-label", "Set your branding", "Name, logo, favicon and accent colour"),
      ],
    },
  ],
};
