import { buildCampaignStarters, CAMPAIGN_STARTERS, DEFAULT_BUTTON_COLOR, type CampaignStarter } from "./starters";

/**
 * Brand seeding for email surfaces (pure, client-safe). Feeds getBranding()
 * values into the designer's blank-canvas starter and the campaign starter
 * gallery so new emails open in the brand's accent instead of stock blue.
 */

export interface EmailBrand {
  color: string | null;
  logo: string | null;
  name: string | null;
}

/** Accent must be a plain hex color — anything else falls back to defaults
 * rather than risking broken inline CSS in an email. */
function safeColor(c: string | null | undefined): string | null {
  return c && /^#[0-9a-f]{3,8}$/i.test(c.trim()) ? c.trim() : null;
}

/** Logos are embedded only from http(s) URLs: Gmail (and most clients) strip
 * data: URIs, which would render as a broken image for the biggest audience. */
function safeLogoUrl(u: string | null | undefined): string | null {
  return u && /^https?:\/\//i.test(u.trim()) ? u.trim() : null;
}

const DEFAULT_ACCENT = "#2563eb";

/** The designer's blank-canvas seed, in brand colors — with an optional logo
 * header section when the brand has a hosted logo. */
export function starterMjml(brand: EmailBrand): string {
  const accent = safeColor(brand.color) ?? DEFAULT_ACCENT;
  const logo = safeLogoUrl(brand.logo);
  const logoSection = logo
    ? `    <mj-section padding="16px 0 0">
      <mj-column>
        <mj-image src="${logo}" alt="${(brand.name ?? "Logo").replace(/"/g, "&quot;")}" width="140px" align="center" padding="0" />
      </mj-column>
    </mj-section>
`
    : "";
  return `<mjml>
  <mj-body width="600px">
${logoSection}    <mj-section padding="24px 0">
      <mj-column>
        <mj-text font-size="24px" font-weight="700" color="#111827">Your headline here</mj-text>
        <mj-text font-size="14px" line-height="1.7" color="#374151">Write your message here. Drag blocks from the panel to build your email — text, images, buttons, columns, dividers, social icons and more.</mj-text>
        <mj-button background-color="${accent}" color="#ffffff" border-radius="8px" href="https://example.com" padding="16px 0">Call to action</mj-button>
      </mj-column>
    </mj-section>
  </mj-body>
</mjml>`;
}

/** The starter gallery with call-to-action buttons in the brand accent; the
 * stock gallery when no (valid) brand color is set. */
export function themedStarters(brand: EmailBrand): CampaignStarter[] {
  const accent = safeColor(brand.color);
  return accent && accent.toLowerCase() !== DEFAULT_BUTTON_COLOR ? buildCampaignStarters(accent) : CAMPAIGN_STARTERS;
}
