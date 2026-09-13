/**
 * What the generated plugin is configured with, and the two constants every
 * other module in this package needs: the plugin slug and its version.
 */

export interface WpPluginConfig {
  appUrl: string;
  siteKey: string;
  chat: boolean;
  tracking: boolean;
  push: boolean;
  /** Ping the CRM to sync on WooCommerce order/product changes (server-side). */
  webhooks: boolean;
  /** Poll the CRM to run an incremental REST sync on a WP-cron schedule. */
  sync: boolean;
  storeHost?: string | null;
  version: string;
}


export const SLUG = "roveki-connector";

/** Single source of truth for the generated plugin's version — used by the plugin
 * header, the update-check endpoint and the download route so self-update works. */
export const WORDPRESS_PLUGIN_VERSION = "1.18.0"; // 1.18.0: rebrand internals to Roveki (REST namespace, options, HMAC tags, headers); 1.17.0: uninstall removes the pairing secret + queued jobs, secret no longer autoloaded, Update URI pins the self-updater; 1.16.0: resume clears coupons (silent full-price charge) + create-order requires a sellable product; 1.15.0: durable queued delivery with retries + widened event catalogue; 1.14.0: thank-you order global authorised by order key; 1.13.0: store-rated delivery options; 1.12.0: price-an-order route; 1.11.0: delivery line + address


/** Escape a value for a single-quoted PHP string literal. */
export function php(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}
