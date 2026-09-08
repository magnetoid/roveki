/**
 * Marketing — reaching people, and the rules that constrain it.
 *
 * Consent is the through-line. Every article that describes a send has to make
 * clear that consent is checked at send time, per recipient, and that no screen
 * here can override it. The app has one hard rule about Omnisend in particular:
 * a push may carry tags and lists but never subscription state, because altering
 * someone's consent from a CRM screen is the failure that matters (ADR 0008/0021,
 * machine-enforced). Say so plainly rather than implying it.
 */
import { type HelpSection, p, h, ul, steps, note, tip, warn, safe, table, go } from "../types";

export const SECTION_MARKETING: HelpSection = {
  id: "marketing",
  title: "Marketing",
  summary: "Segments, campaigns, automations, landing pages and popups.",
  icon: "RiMegaphoneLine",
  articles: [
    {
      slug: "segments-and-lists",
      title: "Segments and lists",
      summary: "Two ways to hold a group of people, and why the difference matters.",
      keywords: ["segments", "lists", "audience", "group", "dynamic", "manual", "target"],
      gates: [{ kind: "role", min: "sales" }],
      routes: ["/segments"],
      related: ["build-a-segment", "run-a-campaign", "ways-to-reach-an-account"],
      body: [
        p("Both hold a group of customers. The difference is who decides who's in it."),
        table(
          ["", "Smart segment", "List"],
          [
            ["Membership", "Rules you write", "People you pick"],
            ["Changes when", "Every sync re-evaluates it", "Only when you edit it"],
            ["Good for", "\"Everyone lapsed over £500\"", "\"These twelve for the trade show\""],
          ],
        ),
        h("which", "Which to reach for"),
        p(
          "Use a segment when the definition is the point — you want whoever currently matches, including people who match tomorrow. Use a list when the membership is the point and you don't want it moving under you.",
        ),
        warn(
          "A segment moves after you schedule against it",
          "That's usually what you want, but it means a campaign built today can go to a slightly different group tomorrow. If you need exactly these people, use a list.",
        ),
        go("/segments", "Segments & lists", "Both live on the same screen"),
      ],
    },
    {
      slug: "build-a-segment",
      title: "Build a segment",
      summary: "Writing rules that pick out the group you meant, and checking they did.",
      keywords: ["segment", "rules", "filter", "criteria", "build", "audience", "conditions"],
      gates: [{ kind: "role", min: "sales" }],
      related: ["segments-and-lists", "ways-to-reach-an-account", "what-revenue-means"],
      body: [
        p(
          "A segment is a set of conditions. Everyone matching them is in it, re-checked every time data arrives.",
        ),
        h("build-it", "Building it"),
        steps(
          { do: "Add your first condition and watch the count.", at: "/segments" },
          { do: "Add more.", then: "Conditions narrow the group — each one you add makes it smaller." },
          { do: "Check the count against your expectation before you use it anywhere." },
        ),
        warn(
          "Check the count, every time",
          "The single most common mistake is a rule that matches everyone or no one. A segment that should be a few dozen people and reports thousands is wrong, and it's much cheaper to notice here than after a send.",
        ),
        h("spend", "Money conditions are ex-VAT"),
        p(
          "Anything about what a customer has spent uses their ex-VAT figures, so it won't tie out against Store Pulse's inc-VAT revenue. That's deliberate — [what the revenue figures mean](/help/reference/what-revenue-means).",
        ),
        tip(
          "Name it for what it means, not how it's built",
          "\"Lapsed high-value\" survives a rule change. \"Spent over 500 and no order in 90 days\" becomes a lie the moment you adjust it.",
        ),
      ],
    },
    {
      slug: "run-a-campaign",
      title: "Run a campaign",
      summary: "One message to a group, once — built, previewed, checked and sent.",
      keywords: ["campaign", "broadcast", "email", "send", "newsletter", "blast", "schedule"],
      gates: [{ kind: "plugin", id: "campaigns" }, { kind: "role", min: "sales" }],
      routes: ["/campaigns"],
      related: ["build-a-segment", "approve-automated-sends", "sending-safely"],
      body: [
        p(
          "A campaign is a single send to an audience. Unlike an automation, it happens once, to whoever is in the group at the moment it goes.",
        ),
        h("flow", "The shape of it"),
        steps(
          { do: "Pick the audience — a segment or a list.", at: "/segments" },
          { do: "Build the message in the editor, or start from a template." },
          { do: "Preview it as a real recipient, with their details filled in." },
          { do: "Review — the checks run here, before anything sends." },
          { do: "Send or schedule." },
        ),
        h("consent", "Consent is checked per person, at send time"),
        p(
          "Not when you built the audience. Someone who unsubscribed in between is skipped, and skipped recipients are reported rather than hidden — so a smaller delivered count than audience count is usually consent working, not a fault.",
        ),
        safe(
          "Nothing here can subscribe someone",
          "No screen in this app can mark a person as subscribed or resubscribe them. Consent only ever comes from what they did — on your shop, in an email, or by replying STOP. See [consent and contact rules](/help/reference/consent-and-contact-rules).",
        ),
        note(
          "The audience is snapshotted when it sends",
          "So a send that takes a while doesn't chase a moving group, and you can see afterwards exactly who it went to.",
        ),
      ],
    },
    {
      slug: "build-an-automation",
      title: "Build an automation",
      summary: "A sequence people enter on a trigger and walk through over time.",
      keywords: ["automation", "sequence", "workflow", "trigger", "steps", "drip", "canvas", "journey"],
      gates: [{ kind: "plugin", id: "automation" }, { kind: "role", min: "sales" }],
      routes: ["/automation"],
      related: ["automation-recipes", "approve-automated-sends", "sending-safely"],
      body: [
        p(
          "Where a campaign is one message to everyone at once, an automation is a path each person walks separately, starting whenever they qualify.",
        ),
        h("pieces", "What it's made of"),
        ul(
          "A **trigger** — what puts someone in.",
          "**Steps** in order — messages, waits, conditions, tags, tasks.",
          "**Exit rules** — what takes someone out early, such as doing the thing you were nudging them towards.",
        ),
        h("build", "Building one"),
        steps(
          { do: "Create the automation and choose its trigger.", at: "/automation" },
          { do: "Lay out the steps on the canvas." },
          { do: "Dry-run it.", then: "That walks a real customer through without sending anything, so you can see the path they'd take." },
          { do: "Turn it on." },
        ),
        warn(
          "Waits are why a mistake compounds",
          "A campaign's mistake goes to a known group, once. An automation's mistake keeps enrolling people until you turn it off. Dry-run first, and check the trigger matches the number of people you expect.",
        ),
        tip(
          "Exit rules matter more than steps",
          "Without one, someone who buys on day one still gets the day-three \"still thinking about it?\" message. That single omission does more damage than any wording.",
        ),
        note(
          "Quiet hours and frequency caps apply",
          "Sends respect your sending window and per-person frequency limits, so an automation can't stack messages onto someone who is already hearing from you — [sending safely](/help/strategy/sending-safely).",
        ),
      ],
    },
    {
      slug: "approve-automated-sends",
      title: "Approve what goes out",
      summary: "Holding sends for a human to check, and what happens while they wait.",
      keywords: ["approval", "approve", "review", "hold", "pending", "queue", "sign off"],
      gates: [{ kind: "plugin", id: "automation" }, { kind: "role", min: "sales" }],
      related: ["build-an-automation", "run-a-campaign", "ai-insights-and-kaisha"],
      body: [
        p(
          "A step can be set to wait for approval instead of sending. The person reaching it stops there until someone says yes.",
        ),
        h("when", "When to use it"),
        ul(
          "Anything the AI drafted — approval is what makes a generated message safe to automate.",
          "High-value accounts, where a generic message would cost you more than it earns.",
          "A new automation's first run, until you trust the shape of it.",
        ),
        h("waiting", "While it waits"),
        p(
          "The customer sits at that step. They aren't dropped and they don't skip ahead. Approve it and they carry on from where they were; reject it and they leave the sequence.",
        ),
        warn(
          "Nothing approves itself after a while",
          "An unapproved send waits indefinitely rather than going out on a timer. That's the safe failure — but it means a forgotten queue is a stalled automation, so check it.",
        ),
      ],
    },
    {
      slug: "landing-pages",
      title: "Landing pages",
      summary: "Build a page, publish it, and capture leads straight into contacts.",
      keywords: ["landing page", "page", "form", "capture", "publish", "editor", "lead"],
      gates: [{ kind: "plugin", id: "landing-pages" }, { kind: "role", min: "sales" }],
      routes: ["/landing-pages"],
      related: ["templates-and-snippets", "popups-and-web-push", "consent-and-contact-rules"],
      body: [
        p(
          "A drag-and-drop editor for standalone pages with a public address. Someone filling in the form becomes a contact here, immediately.",
        ),
        h("flow", "Building and publishing"),
        steps(
          { do: "Create a page and lay it out in the editor.", at: "/landing-pages" },
          { do: "Add a form if you want to capture anyone." },
          { do: "Publish.", then: "It gets a public URL you can send people to." },
        ),
        h("consent", "The form is where consent starts"),
        p(
          "If you intend to market to people who sign up, the form has to ask — clearly, and not pre-ticked. A contact created without that is a contact you can talk to, not one you can campaign at.",
        ),
        note(
          "It publishes on your own domain if you have one",
          "With a custom domain configured, pages appear under it rather than the default — [white-label and branding](/help/admin/white-label-and-branding).",
        ),
      ],
    },
    {
      slug: "popups-and-web-push",
      title: "Popups and web push",
      summary: "On-site popups and browser notifications — both opt-in, both separate plugins.",
      keywords: ["popup", "web push", "notification", "on-site", "banner", "subscribe", "browser"],
      gates: [{ kind: "plugin", id: "tracking" }, { kind: "plugin", id: "webpush" }],
      related: ["install-the-store-plugin", "website-and-live", "consent-and-contact-rules"],
      body: [
        p(
          "Two ways to reach someone who isn't reading email: a popup while they're on your site, and a browser notification after they've left.",
        ),
        table(
          ["", "Popups", "Web push"],
          [
            ["Plugin", "Tracking & popups", "Web Push"],
            ["Reaches", "Someone on your site now", "Someone who allowed notifications"],
            ["Needs", "The store plugin installed", "The visitor's explicit browser permission"],
          ],
        ),
        h("popups", "Popups"),
        p(
          "Shown by the tracking script on your store, targeted by what the visitor is doing. Most useful for capturing an email from someone about to leave.",
        ),
        h("push", "Web push"),
        p(
          "The browser asks the visitor for permission and they say yes or no. You cannot send to anyone who hasn't allowed it, and they can revoke it in their browser at any time without telling you — so the audience shrinks by itself and that's normal.",
        ),
        warn(
          "Ask at the right moment",
          "A permission prompt on arrival gets refused, and a refusal is close to permanent — the browser stops asking. Trigger it after someone has shown interest instead.",
        ),
      ],
    },
    {
      slug: "templates-and-snippets",
      title: "Templates and reusable content",
      summary: "Save a message once, keep it consistent, and personalise it safely.",
      keywords: ["template", "snippet", "reuse", "personalisation", "merge tag", "signature", "design"],
      gates: [{ kind: "role", min: "sales" }],
      routes: ["/settings/templates"],
      related: ["run-a-campaign", "build-an-automation", "landing-pages"],
      body: [
        p(
          "Anything you send more than twice belongs in a template. Beyond saving time, it's what stops five people describing the same thing five different ways.",
        ),
        h("personalisation", "Personalisation needs a fallback"),
        p(
          "Merge fields fill in a recipient's details. Every one of them can be empty for someone, so give each a fallback — \"Hi there\" is fine; \"Hi ,\" tells the reader they're on a list.",
        ),
        tip(
          "Preview as a real person, not as yourself",
          "Preview against an actual contact with gaps in their record, rather than a tidy example. That's the version that finds the empty merge field.",
        ),
        note(
          "Templates aren't only for email",
          "The same idea covers the replies you type in the inbox all day. Saving those is usually the bigger time saving.",
        ),
      ],
    },
  ],
};
