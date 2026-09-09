/**
 * Starter landing-page templates loaded into the GrapesJS editor on first open.
 * Each is plain HTML + CSS (the editor's setComponents/setStyle). Every template
 * contains the fixed lead-form markup the runtime + submit endpoint agree on:
 *   form[data-roveki-lead-form] with inputs name=name|email|phone|company|message,
 *   a consent checkbox (name=consent), and a hidden honeypot (name=website).
 * Keep field names in sync with runtime.ts + /api/public/landing/submit.
 */

export interface LandingTemplate {
  id: string;
  name: string;
  description: string;
  html: string;
  css: string;
}

/** The canonical lead-capture form — reused across templates + the editor block. */
export const LEAD_FORM_HTML = `
  <form data-roveki-lead-form class="dl-form">
    <div class="dl-hp" aria-hidden="true"><label>Leave this empty<input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>
    <input class="dl-input" type="text" name="name" placeholder="Your name">
    <input class="dl-input" type="email" name="email" placeholder="Email address" required>
    <input class="dl-input" type="tel" name="phone" placeholder="Phone (optional)">
    <input class="dl-input" type="text" name="company" placeholder="Company (optional)">
    <textarea class="dl-input" name="message" rows="3" placeholder="Anything we should know? (optional)"></textarea>
    <label class="dl-consent"><input type="checkbox" name="consent"> I agree to be contacted about products and offers.</label>
    <button type="submit" class="dl-btn">Get in touch</button>
  </form>`;

const FORM_CSS = `
.dl-form{display:flex;flex-direction:column;gap:10px;max-width:420px;margin:0 auto}
.dl-input{width:100%;padding:12px 14px;border:1px solid #d1d5db;border-radius:8px;font-size:15px;font-family:inherit;box-sizing:border-box}
.dl-consent{display:flex;gap:8px;align-items:flex-start;font-size:13px;color:#6b7280;text-align:left}
.dl-btn{padding:13px 18px;border:0;border-radius:8px;background:#111827;color:#fff;font-size:15px;font-weight:600;cursor:pointer}
.dl-btn:hover{opacity:.9}
.dl-hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}`;

const BASE_CSS = `
*{box-sizing:border-box}
body{margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;line-height:1.5}
.dl-wrap{max-width:960px;margin:0 auto;padding:56px 24px}
.dl-hero{text-align:center}
.dl-hero h1{font-size:40px;line-height:1.1;margin:0 0 16px}
.dl-hero p{font-size:19px;color:#4b5563;margin:0 auto 32px;max-width:560px}
.dl-eyebrow{text-transform:uppercase;letter-spacing:.08em;font-size:13px;font-weight:700;color:#2563eb;margin:0 0 12px}
.dl-card{background:#f9fafb;border:1px solid #e5e7eb;border-radius:16px;padding:32px}
.dl-grid{display:grid;grid-template-columns:1fr;gap:32px;align-items:center}
@media(min-width:760px){.dl-grid{grid-template-columns:1fr 1fr}.dl-hero h1{font-size:52px}}
.dl-list{list-style:none;padding:0;margin:24px 0;text-align:left}
.dl-list li{padding:8px 0 8px 28px;position:relative;color:#374151}
.dl-list li:before{content:'✓';position:absolute;left:0;color:#16a34a;font-weight:700}
${FORM_CSS}`;

export const LANDING_TEMPLATES: LandingTemplate[] = [
  {
    id: "hero-form",
    name: "Hero + lead form",
    description: "A centred headline and a lead-capture form — the workhorse for offers and sign-ups.",
    html: `<div class="dl-wrap dl-hero">
  <p class="dl-eyebrow">Your offer</p>
  <h1>A headline that sells the offer</h1>
  <p>One or two sentences on why it's worth their details. Keep it specific and benefit-led.</p>
  <div class="dl-card">${LEAD_FORM_HTML}</div>
</div>`,
    css: BASE_CSS,
  },
  {
    id: "product-promo",
    name: "Product promo",
    description: "Two-column layout: benefits on one side, the form on the other.",
    html: `<div class="dl-wrap">
  <div class="dl-grid">
    <div>
      <p class="dl-eyebrow">New in</p>
      <h1 style="font-size:38px;margin:0 0 12px">Introduce a product or range</h1>
      <p style="color:#4b5563;font-size:18px">Say what it is and who it's for.</p>
      <ul class="dl-list">
        <li>Key benefit one</li>
        <li>Key benefit two</li>
        <li>Key benefit three</li>
      </ul>
    </div>
    <div class="dl-card">
      <h2 style="margin:0 0 16px;text-align:center;font-size:22px">Request samples</h2>
      ${LEAD_FORM_HTML}
    </div>
  </div>
</div>`,
    css: BASE_CSS,
  },
  {
    id: "event-webinar",
    name: "Event / webinar",
    description: "Register-for-an-event layout with date, details and a sign-up form.",
    html: `<div class="dl-wrap dl-hero">
  <p class="dl-eyebrow">Live event</p>
  <h1>Register for the event</h1>
  <p>Date · Time · Location or link. A line on what attendees will get.</p>
  <div class="dl-card" style="max-width:480px;margin:0 auto">
    <h2 style="margin:0 0 16px;font-size:20px">Save your place</h2>
    ${LEAD_FORM_HTML}
  </div>
</div>`,
    css: BASE_CSS,
  },
];

export function getTemplate(id: string): LandingTemplate | null {
  return LANDING_TEMPLATES.find((t) => t.id === id) ?? null;
}
