/**
 * The plugin file header WordPress reads, the HPOS compatibility
 * declaration, and the five feature toggles — the only part of the plugin the
 * CRM's settings are baked into.
 */
import type { WpPluginConfig } from "./config";
import { php, SLUG } from "./config";

export function headerPhp(cfg: WpPluginConfig): string {
  const bool = (x: boolean) => (x ? "true" : "false");
  const forWhom = cfg.storeHost ? ` for ${cfg.storeHost}` : "";
  return `<?php
/**
 * Plugin Name: Roveki CRM Connector
 * Description: Connects this WordPress / WooCommerce site to your Roveki CRM${forWhom} — data sync (webhooks + incremental REST sync), on-site tracking & live chat, and web push. Settings under Settings → Roveki CRM.
 * Version: ${cfg.version}
 * Author: Roveki CRM
 * License: GPL-2.0-or-later
 * Requires at least: 5.9
 * Requires PHP: 7.4
 * Update URI: false
 */

/*
 * Three headers above are load-bearing, not decoration.
 *
 * "Update URI: false" is the important one. This plugin is distributed privately
 * and updates itself through its own pre_set_site_transient_update_plugins
 * filter. Without this header WordPress consults wordpress.org for any plugin
 * whose directory slug matches one published there — so if anyone ever published
 * "roveki-connector" on .org, every store running this would be offered THEIR
 * code as an update to ours. "false" stops the .org lookup; it does not disable
 * the self-updater, which hooks an earlier filter and still fires.
 *
 * "Requires PHP: 7.4" is stricter than this file actually needs (it parses on
 * 7.0 — Throwable and ?? are the newest things in it), and that is deliberate:
 * WooCommerce requires 7.4, so advertising anything lower would promise support
 * for a configuration where the half of this plugin that matters cannot run.
 * "Requires at least: 5.9" follows the same chain — it is the WordPress floor for
 * the WooCommerce versions whose HPOS API this declares compatibility with.
 */

if (!defined('ABSPATH')) { exit; }

define('ROVEKI_APP', '${php(cfg.appUrl)}');
define('ROVEKI_KEY', '${php(cfg.siteKey)}');
define('ROVEKI_VERSION', '${cfg.version}');
define('ROVEKI_SLUG', '${SLUG}');
define('ROVEKI_BASENAME', ROVEKI_SLUG . '/' . ROVEKI_SLUG . '.php');

/** Declare High-Performance Order Storage (HPOS) compatibility so the plugin
 * keeps working — and isn't auto-disabled — on stores using custom order tables.
 * All the order hooks below are WooCommerce-native and fire under both storages. */
add_action('before_woocommerce_init', function () {
  if (class_exists('\\Automattic\\WooCommerce\\Utilities\\FeaturesUtil')) {
    \\Automattic\\WooCommerce\\Utilities\\FeaturesUtil::declare_compatibility('custom_order_tables', __FILE__, true);
  }
});

/** Read a boolean feature toggle, falling back to the baked default until saved. */
function roveki_opt($name, $default) {
  $v = get_option($name, null);
  if ($v === null) { return $default; }
  return ($v === '1' || $v === 1 || $v === true);
}
function roveki_chat_on()     { return roveki_opt('roveki_chat',     ${bool(cfg.chat)}); }
function roveki_track_on()    { return roveki_opt('roveki_track',    ${bool(cfg.tracking)}); }
function roveki_push_on()     { return roveki_opt('roveki_push',     ${bool(cfg.push)}); }
function roveki_webhooks_on() { return roveki_opt('roveki_webhooks', ${bool(cfg.webhooks)}); }
function roveki_sync_on()     { return roveki_opt('roveki_sync',     ${bool(cfg.sync)}); }`;
}
