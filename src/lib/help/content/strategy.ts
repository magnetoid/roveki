/**
 * "Strategy & plays" — what to send, to whom, and when.
 *
 * Almost entirely embeds over ../playbook.ts, which had been unreachable since
 * /playbook was removed. The articles frame it; the data stays the single source,
 * so the guides and the segment-detail strategy card can never disagree.
 *
 * Named "strategy" rather than "playbook" on purpose: this repo already has two
 * things called playbook (the manual, and Kaisha's live advice), and a third
 * would be one too many.
 */
import { type HelpSection, p, h, ul, steps, note, tip, warn, go, embed } from "../types";

export const SECTION_STRATEGY: HelpSection = {
  id: "strategy",
  title: "Strategy & plays",
  summary: "What to send, to whom, and when — the operating manual for a B2B skincare account base.",
  icon: "RiCompass3Line",
  articles: [
    {
      slug: "ways-to-reach-an-account",
      title: "The ways to reach an account",
      summary: "Every route you have to a customer, and which one suits which situation.",
      keywords: ["channels", "reach", "contact", "outreach", "targeting", "how to contact"],
      related: ["channels-and-account-types", "consent-and-contact-rules"],
      body: [
        p("You have more routes to a customer than most shops use. The mistake is defaulting to email for everything."),
        embed({ id: "targeting-ways" }),
        tip(
          "Match the route to the urgency",
          "A reorder that's a week overdue is an email. A £3,000 account that's gone quiet for two months is a phone call. Sending the second as a bulk email is how you lose it politely.",
        ),
        go("/segments", "Build a segment to reach a group"),
      ],
    },
    {
      slug: "push-to-omnisend",
      title: "Push a segment to Omnisend",
      summary: "Send a group over as a tag or list — and what the app deliberately will not touch.",
      keywords: ["omnisend", "push", "sync", "tags", "email platform", "export segment"],
      gates: [{ kind: "needs", text: "Omnisend connected, and writing switched on" }],
      // Handed /settings/connectors over to setup/connect-a-service, which is
      // what someone standing on that page is actually trying to do. This one is
      // a play you run once the connection exists.
      related: ["consent-and-contact-rules", "what-the-app-will-never-do"],
      body: [
        p(
          "If you run email in Omnisend, a segment here can become a tag or list there — so the targeting you worked out in the CRM is the targeting your emails use.",
        ),
        h("off-by-default", "It's off until you turn it on"),
        p(
          "Reading from Omnisend happens automatically. **Writing to it does not.** Until an admin enables it in Settings → Connectors, this app only ever pulls from Omnisend and never sends anything back.",
        ),
        warn(
          "Consent is never part of what gets pushed",
          "Even with writing enabled, a push carries tags and list membership and **nothing about subscription status**. The app is incapable of subscribing or unsubscribing anyone in Omnisend — that is enforced in the code, not just intended. Someone's consent can only ever be changed by them, or by you in Omnisend directly.",
        ),
        h("how", "How to push one"),
        steps(
          { do: "Open the segment you want to send over.", at: "/segments" },
          { do: "Check the count is what you expect.", then: "This is the moment to catch a rule that matches everyone." },
          { do: "Push it — run the dry-run first if you're unsure.", then: "The dry-run reports exactly what it would do without doing it." },
        ),
        note(
          "Per-person opens and clicks don't come back",
          "Omnisend's API doesn't expose them, so this app can't show you who opened what. Engagement here is built from subscription status and your own website tracking instead.",
        ),
      ],
    },
    {
      slug: "the-nine-plays",
      title: "The plays",
      summary: "Ready-to-run campaign strategies, each with who to target and what to say.",
      keywords: ["plays", "campaigns", "strategy", "what to send", "ideas", "templates"],
      related: ["automation-recipes", "run-a-campaign"],
      body: [
        p(
          "Each play is a complete idea: who it's for, why they'll care, and what the message should do. They're written for a UK B2B skincare and aesthetics account base, so the examples assume clinics, prescribers and academies rather than consumers.",
        ),
        note(
          "These also appear where you need them",
          "Open any segment and its detail page shows the matching play. This page is the whole set in one place, for when you're planning rather than executing.",
        ),
        embed({ id: "plays" }),
        go("/segments", "Pick a segment and run one"),
      ],
    },
    {
      slug: "automation-recipes",
      title: "Automations worth building",
      summary: "Concrete sequences you can build in the engine, with the trigger and the steps.",
      keywords: ["automation", "recipes", "sequences", "flows", "triggers", "ideas"],
      gates: [{ kind: "plugin", id: "automation" }, { kind: "role", min: "sales" }],
      // /automation belongs to marketing/build-an-automation: someone standing on
      // that screen wants to know how to work it, not which sequences are worth
      // building. Same call as /settings/connectors going to setup/connect-a-service.
      related: ["build-an-automation", "approve-automated-sends"],
      body: [
        p("Each of these is buildable on the canvas today. Start with one, watch it for a fortnight, then add the next."),
        embed({ id: "automation-recipes" }),
        warn(
          "Build it with approvals on first",
          "Every automation starts approval-first: messages queue for you to review rather than going out. Leave it that way until you've seen a full cycle of real drafts. Turning auto-send on is a deliberate decision, per flow.",
        ),
        go("/automation", "Open Automation", "Sales and above"),
      ],
    },
    {
      slug: "channels-and-account-types",
      title: "Which channel, which account type",
      summary: "What each channel is good at, and how to grow each kind of account.",
      keywords: ["channels", "email", "sms", "whatsapp", "phone", "account types", "clinic", "wholesale"],
      related: ["ways-to-reach-an-account", "handle-a-conversation"],
      body: [
        h("channels", "The channels"),
        p("Each one has a job it does better than the others, and a way of being misused."),
        embed({ id: "channels" }),
        h("account-types", "The account types"),
        p("A prescriber, an academy and a wholesale account want different things from you. Treating them identically is the most expensive habit in B2B."),
        embed({ id: "account-types" }),
      ],
    },
    {
      slug: "sending-safely",
      title: "The rules that keep sends safe",
      summary: "Hard-won operating tips — and the ones the app enforces for you whether you remember or not.",
      keywords: ["safe", "rules", "tips", "mistakes", "consent", "best practice", "avoid"],
      related: ["consent-and-contact-rules", "approve-automated-sends"],
      body: [
        p("The first list is judgement. The second is enforced by the app whether you remember it or not."),
        h("judgement", "Things worth remembering"),
        embed({ id: "tips" }),
        h("enforced", "Things you don't have to remember"),
        ul(
          "**Consent is re-checked at the moment of sending**, never at the moment of enrolment. Someone who qualifies on Monday and unsubscribes on Wednesday is skipped on Friday.",
          "**\"Do not contact\" stops everything**; an email unsubscribe stops email only. They're separate on purpose — someone who's had enough of your newsletter may still want the call about their order.",
          "**A test send always goes to your own address**, whatever channel the campaign uses.",
          "**A scheduled campaign is locked.** To change it, cancel and duplicate — so an edit can't half-apply to a send already in flight.",
          "**A send that stalls is never silently retried.** For a broadcast, sending twice is worse than not sending.",
        ),
        tip(
          "Simulation mode",
          "An admin can put the whole app into simulation, where every outbound message is blocked and logged instead of sent. There's an amber chip in the top bar whenever it's on. It's the right way to rehearse a big send.",
        ),
      ],
    },
  ],
};
