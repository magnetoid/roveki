import type { CampaignChannel } from "@/lib/campaigns/types";

/**
 * Ready-made campaign starters shown in the "New campaign → From template"
 * chooser. Each seeds a draft's name/channel/subject/body; the body is plain
 * inline-styled HTML that the GrapesJS designer re-opens (legacyToMjml) for
 * further editing. Personalization tokens use the {first_name|fallback} form
 * resolved per-recipient at send time.
 */
export interface CampaignStarter {
  id: string;
  name: string;
  description: string;
  channel: CampaignChannel;
  subject: string;
  body: string;
}

export const wrap = (inner: string) =>
  `<div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#1f2937;line-height:1.6;">${inner}</div>`;

export const DEFAULT_BUTTON_COLOR = "#111827";

const button = (label: string, color = DEFAULT_BUTTON_COLOR) =>
  `<p style="text-align:center;margin:28px 0;"><a href="https://" style="background:${color};color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;display:inline-block;font-weight:600;">${label}</a></p>`;

/** The starter gallery with every call-to-action button in the given color —
 * lets the brand accent flow into "New campaign → From template" seeds. */
export function buildCampaignStarters(buttonColor = DEFAULT_BUTTON_COLOR): CampaignStarter[] {
  return starterList(buttonColor);
}

export const CAMPAIGN_STARTERS: CampaignStarter[] = starterList(DEFAULT_BUTTON_COLOR);

function starterList(color: string): CampaignStarter[] {
  return [
  {
    id: "welcome",
    name: "Welcome",
    description: "Greet a new customer and point them to what matters first.",
    channel: "email",
    subject: "Welcome to {company|the family}, {first_name|there} 👋",
    body: wrap(
      `<h1 style="font-size:22px;margin:0 0 12px;">Welcome, {first_name|there}!</h1>` +
        `<p>We're really glad you're here. Everything you order helps us learn what your skin needs — and we'll only ever send you things worth your time.</p>` +
        `<p>Here's what to do first:</p>` +
        `<ul><li>Browse your recommended products</li><li>Save your favourites</li><li>Reach out any time — we reply fast</li></ul>` +
        button("Explore your recommendations", color) +
        `<p style="color:#6b7280;font-size:13px;">With care,<br/>The team</p>`,
    ),
  },
  {
    id: "restock",
    name: "Restock reminder",
    description: "Nudge a customer who's due to reorder a favourite.",
    channel: "email",
    subject: "{first_name|Hi} — time for a restock?",
    body: wrap(
      `<h1 style="font-size:22px;margin:0 0 12px;">Running low, {first_name|there}?</h1>` +
        `<p>Based on your last order, you're about due for a top-up. Reorder in a couple of taps and we'll get it out to you today.</p>` +
        button("Reorder now", color) +
        `<p style="color:#6b7280;font-size:13px;">Not ready yet? No problem — we'll be here.</p>`,
    ),
  },
  {
    id: "winback",
    name: "Win-back",
    description: "Reach out to a lapsed customer with a reason to return.",
    channel: "email",
    subject: "We've missed you, {first_name|there}",
    body: wrap(
      `<h1 style="font-size:22px;margin:0 0 12px;">It's been a while</h1>` +
        `<p>We noticed it's been a few months since your last order, {first_name|there}. A lot has changed — new products, better formulas, faster delivery.</p>` +
        `<p>Come see what's new. If there's anything we can do better, just reply — a real person reads every message.</p>` +
        button("See what's new", color) +
        `<p style="color:#6b7280;font-size:13px;">Hope to see you soon.</p>`,
    ),
  },
  {
    id: "newsletter",
    name: "Newsletter",
    description: "A simple monthly update — news, a tip, and one call to action.",
    channel: "email",
    subject: "This month at {company|the clinic}",
    body: wrap(
      `<h1 style="font-size:22px;margin:0 0 12px;">This month's edit</h1>` +
        `<p>Hi {first_name|there}, here's what's worth knowing this month.</p>` +
        `<h2 style="font-size:16px;margin:20px 0 6px;">What's new</h2>` +
        `<p>Add a short line about a new product or arrival.</p>` +
        `<h2 style="font-size:16px;margin:20px 0 6px;">Tip of the month</h2>` +
        `<p>A quick, genuinely useful tip your customers will thank you for.</p>` +
        button("Read more", color) +
        `<p style="color:#6b7280;font-size:13px;">See you next month.</p>`,
    ),
  },
  ];
}
