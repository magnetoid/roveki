/** Message templates (§11/§20). PURE module — safe to import in client
 * components (no DB). DB-backed CRUD lives in `templates-store.ts` (server). */

export const TEMPLATE_CHANNELS = [
  { value: "any", label: "Any channel" },
  { value: "email", label: "Email" },
  { value: "sms", label: "SMS" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "telegram", label: "Telegram" },
  { value: "push", label: "Push" },
] as const;

export type TemplateChannel = (typeof TEMPLATE_CHANNELS)[number]["value"];

/** "plain" templates keep their text in `body`; "html" templates hold sending
 * HTML in `body` + a re-editable GrapesJS project in `designDoc`. */
export type TemplateFormat = "plain" | "html";

/** Variables a template body/subject may reference, e.g. "Hi {name}" or, with a
 * fallback, "Hi {first_name|there}". */
export const TEMPLATE_VARIABLES = [
  "name",
  "first_name",
  "last_name",
  "full_name",
  "clinic",
  "company",
  "email",
  "city",
  "country",
  "product",
  // customer_metrics.recency_days. The only computed variable in the list —
  // it is blank for a contact who has never ordered, so copy that uses it
  // wants the fallback form: "{days_since_order|a while}".
  "days_since_order",
] as const;

export interface MessageTemplate {
  key: string;
  label: string;
  channel: TemplateChannel;
  category?: string;
  subject?: string;
  body: string;
}

/** Built-in starter templates, seeded into the DB on first run / "Restore
 * defaults". After seeding, the DB is the source of truth. */
export const DEFAULT_TEMPLATES: MessageTemplate[] = [
  { key: "reorder", label: "Reorder reminder", channel: "any", category: "Retention", body: "Hi {name}, it's about time to restock at {clinic}. Shall I get your usual order ready?" },
  { key: "sample", label: "Sample follow-up", channel: "any", category: "Sales", body: "Hi {name}, did you get a chance to try the sample? Happy to answer any questions." },
  { key: "roveki", label: "Roveki intro", channel: "email", category: "Sales", subject: "A quick idea for {clinic}", body: "Hi {name}, I think Roveki would be a great fit for {clinic}. Can I send over some info and a sample?" },
  { key: "winback", label: "Lapsed / win-back", channel: "any", category: "Retention", body: "Hi {name}, we've missed you at {clinic}! Here's a little something to welcome you back." },
  { key: "vip", label: "VIP thank-you", channel: "any", category: "Relationship", body: "Hi {name}, thank you for being one of our most valued clinics. Let me know if there's anything you need." },
  { key: "training", label: "Training invite", channel: "email", category: "Relationship", subject: "Product training for {clinic}", body: "Hi {name}, we're running a product training session soon — would {clinic} like a place?" },
  { key: "backinstock", label: "Back in stock", channel: "sms", category: "Sales", body: "Hi {name}, good news — the item you wanted is back in stock. Want me to reserve some for {clinic}?" },
  { key: "complaint", label: "Complaint response", channel: "any", category: "Support", body: "Hi {name}, I'm sorry about the issue with your recent order. I'm looking into it now and will make it right." },
  { key: "productrec", label: "Product recommendation", channel: "any", category: "Sales", body: "Hi {name}, based on what's working well at {clinic}, I think {product} would be a great addition. Want me to send details or a sample?" },
  { key: "whatsapp_optin", label: "WhatsApp opt-in request", channel: "whatsapp", category: "Relationship", body: "Hi {name}, it's Roveki CRM. Is it OK to send order updates and offers for {clinic} here on WhatsApp? Reply YES to opt in." },
  { key: "push_restock", label: "Restock alert (push)", channel: "push", category: "Sales", subject: "Back in stock", body: "{product} is back in stock — tap to order before it sells out again." },
  { key: "push_offer", label: "Flash offer (push)", channel: "push", category: "Sales", subject: "Today only", body: "15% off {product} today only at Roveki CRM. Tap to shop." },
];

/** Back-compat alias for earlier imports. */
export const MESSAGE_TEMPLATES = DEFAULT_TEMPLATES;

/** Fill {name}/{first_name}/{company}… placeholders. Supports a per-token
 * fallback used when the value is missing or blank: `{first_name|there}`.
 * Unknown keys with no fallback → "". */
export function renderTemplate(body: string, vars: Record<string, string>): string {
  return body.replace(/\{(\w+)(?:\|([^{}]*))?\}/g, (_, k: string, fallback?: string) => {
    const v = vars[k];
    return v != null && v.trim() !== "" ? v : (fallback ?? "");
  });
}

export function channelLabel(channel: string): string {
  return TEMPLATE_CHANNELS.find((c) => c.value === channel)?.label ?? channel;
}

/** Whether `tpl` applies to a composer set to `channel` ("any" matches all). */
export function templateMatchesChannel(tplChannel: string, channel: string): boolean {
  return tplChannel === "any" || tplChannel === channel;
}
