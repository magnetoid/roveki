// src/lib/connectors/wordpress-plugin.ts
//
// Generates a self-contained WordPress plugin that wires a WordPress / WooCommerce
// site to this CRM by injecting the already-public embed scripts (live chat,
// on-site tracking + WooCommerce events, web push) and serving the push service
// worker same-origin. Output is a real .zip (single stored file, hand-built so no
// zip dependency is needed) that installs via WP → Plugins → Add New → Upload.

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

const SLUG = "derma-crm-connector";

/** Single source of truth for the generated plugin's version — used by the plugin
 * header, the update-check endpoint and the download route so self-update works. */
export const WORDPRESS_PLUGIN_VERSION = "1.17.0"; // 1.17.0: uninstall removes the pairing secret + queued jobs, secret no longer autoloaded, Update URI pins the self-updater; 1.16.0: resume clears coupons (silent full-price charge) + create-order requires a sellable product; 1.15.0: durable queued delivery with retries + widened event catalogue; 1.14.0: thank-you order global authorised by order key; 1.13.0: store-rated delivery options; 1.12.0: price-an-order route; 1.11.0: delivery line + address

/** Escape a value for a single-quoted PHP string literal. */
function php(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

export function renderPluginPhp(cfg: WpPluginConfig): string {
  const forWhom = cfg.storeHost ? ` for ${cfg.storeHost}` : "";
  const bool = (b: boolean) => (b ? "true" : "false");
  return `<?php
/**
 * Plugin Name: Derma CRM Connector
 * Description: Connects this WordPress / WooCommerce site to your Derma CRM${forWhom} — data sync (webhooks + incremental REST sync), on-site tracking & live chat, and web push. Settings under Settings → Derma CRM.
 * Version: ${cfg.version}
 * Author: Derma CRM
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
 * "derma-crm-connector" on .org, every store running this would be offered THEIR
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

define('DERMA_CRM_APP', '${php(cfg.appUrl)}');
define('DERMA_CRM_KEY', '${php(cfg.siteKey)}');
define('DERMA_CRM_VERSION', '${cfg.version}');
define('DERMA_CRM_SLUG', '${SLUG}');
define('DERMA_CRM_BASENAME', DERMA_CRM_SLUG . '/' . DERMA_CRM_SLUG . '.php');

/** Declare High-Performance Order Storage (HPOS) compatibility so the plugin
 * keeps working — and isn't auto-disabled — on stores using custom order tables.
 * All the order hooks below are WooCommerce-native and fire under both storages. */
add_action('before_woocommerce_init', function () {
  if (class_exists('\\Automattic\\WooCommerce\\Utilities\\FeaturesUtil')) {
    \\Automattic\\WooCommerce\\Utilities\\FeaturesUtil::declare_compatibility('custom_order_tables', __FILE__, true);
  }
});

/** Read a boolean feature toggle, falling back to the baked default until saved. */
function derma_crm_opt($name, $default) {
  $v = get_option($name, null);
  if ($v === null) { return $default; }
  return ($v === '1' || $v === 1 || $v === true);
}
function derma_crm_chat_on()     { return derma_crm_opt('derma_crm_chat',     ${bool(cfg.chat)}); }
function derma_crm_track_on()    { return derma_crm_opt('derma_crm_track',    ${bool(cfg.tracking)}); }
function derma_crm_push_on()     { return derma_crm_opt('derma_crm_push',     ${bool(cfg.push)}); }
function derma_crm_webhooks_on() { return derma_crm_opt('derma_crm_webhooks', ${bool(cfg.webhooks)}); }
function derma_crm_sync_on()     { return derma_crm_opt('derma_crm_sync',     ${bool(cfg.sync)}); }

/**
 * Ask the CRM to run an incremental pull from the Woo REST API (the CRM reads
 * only — it never writes to this store). Non-blocking so it never slows the
 * shop; a 30s transient coalesces a burst of changes into one ping, and the CRM
 * debounces again on its side.
 */
function derma_crm_ping() {
  if (get_transient('derma_crm_ping_lock')) { return; }
  set_transient('derma_crm_ping_lock', 1, 30);
  // Deferred for the same reason the event push is: this is the 15-minute SAFETY
  // NET, and it used to run on the identical fire-and-forget mechanism as the
  // thing it was meant to back up. Both failing the same way at the same time is
  // what turned a dropped order into ~12h of staleness instead of ~15 minutes.
  if (function_exists('as_schedule_single_action')) {
    as_schedule_single_action(time(), 'derma_crm_ping_job', array(), 'derma-crm');
    return;
  }
  wp_schedule_single_event(time(), 'derma_crm_ping_job', array(), true);
  if (function_exists('spawn_cron')) { spawn_cron(); }
}

add_action('derma_crm_ping_job', 'derma_crm_ping_deliver');

/** Deliver the pull nudge. No retry ladder: unlike an event this carries no id
 *  that could be lost, it only asks the CRM to run an incremental pull, and the
 *  cron re-issues it every 15 minutes. Blocking only so a failure is visible. */
function derma_crm_ping_deliver() {
  $res = wp_remote_post(DERMA_CRM_APP . '/api/ingest/woo?key=' . rawurlencode(DERMA_CRM_KEY), array(
    'timeout'             => 8,
    'blocking'            => true,
    'redirection'         => 0,
    'limit_response_size' => 16384,
    'user-agent'          => 'DermaCRM/' . DERMA_CRM_VERSION . '; ' . home_url(),
    'headers'             => array('X-Derma-Key' => DERMA_CRM_KEY),
    'body'                => array('site' => home_url()),
  ));
  if (is_wp_error($res)) {
    update_option('derma_crm_last_ping_error', gmdate('c') . ' ' . $res->get_error_message(), false);
    return;
  }
  $code = (int) wp_remote_retrieve_response_code($res);
  if ($code >= 200 && $code < 300) { delete_option('derma_crm_last_ping_error'); return; }
  update_option('derma_crm_last_ping_error', gmdate('c') . ' HTTP ' . $code, false);
}

/**
 * Queue a change event for delivery to the CRM.
 *
 * Sends only { event, id } — the CRM pulls the AUTHORITATIVE record from the Woo
 * REST API by that id; it never trusts a pushed payload and never writes back to
 * this store.
 *
 * DELIVERY IS DEFERRED, NOT FIRE-AND-FORGET. This used to POST inline with
 * 'blocking' => false and a 0.5s timeout. A non-blocking request returns a
 * synthetic response, so there was no status to inspect, nothing inspected it,
 * and nothing was persisted — a 0.5s budget has to cover DNS + TCP + TLS + send,
 * so a single cold start dropped the event with no trace on either side. The CRM
 * cannot ask for a redelivery it never heard about, which makes WordPress the
 * only place this is fixable. Cost of one drop: the order missing from the CRM
 * until the nightly pull ~12h later, the salesperson never told the customer
 * paid, and that customer's money figures never refreshed.
 *
 * Queueing keeps the shop fast for the same reason non-blocking did — the
 * shopper's request returns immediately — while giving delivery somewhere to
 * retry FROM.
 */
function derma_crm_push_event($event, $id) {
  $uuid = function_exists('wp_generate_uuid4') ? wp_generate_uuid4() : md5(uniqid('', true));
  derma_crm_enqueue_delivery($event, (int) $id, $uuid, 0, 0);
}

/** Schedule one delivery attempt. Action Scheduler ships WITH WooCommerce, so it
 *  is the reliable path here; WP-Cron is the fallback, spawned explicitly so a
 *  quiet store with no follow-up traffic still delivers. */
function derma_crm_enqueue_delivery($event, $id, $uuid, $attempt, $delay) {
  $args = array($event, (int) $id, $uuid, (int) $attempt);
  $when = time() + max(0, (int) $delay);
  if (function_exists('as_schedule_single_action')) {
    as_schedule_single_action($when, 'derma_crm_deliver', $args, 'derma-crm');
    return;
  }
  // The trailing true makes a duplicate schedule an error rather than a silent
  // no-op, so a genuine clash surfaces instead of losing the event.
  wp_schedule_single_event($when, 'derma_crm_deliver', $args, true);
  if ($delay <= 0 && function_exists('spawn_cron')) { spawn_cron(); }
}

/** How many times a single event is attempted before it is parked. */
function derma_crm_max_attempts() { return 6; }

add_action('derma_crm_deliver', 'derma_crm_deliver_event', 10, 4);

/**
 * Deliver one queued event, and decide whether a failure is worth repeating.
 *
 * BLOCKING on purpose: this runs in a background job, not the shopper's request,
 * so there is a real response to classify. The distinction that matters is
 * permanent vs transient — retrying a 400 forever is noise, while giving up on a
 * 503 is the data loss this whole mechanism exists to prevent.
 */
function derma_crm_deliver_event($event, $id, $uuid, $attempt = 0) {
  $attempt = (int) $attempt;
  $body = wp_json_encode(array('event' => $event, 'id' => (int) $id, 'uuid' => $uuid, 'attempt' => $attempt));
  $headers = array(
    'Content-Type'     => 'application/json',
    'X-Derma-Key'      => DERMA_CRM_KEY,
    'X-Derma-Event-Id' => $uuid,
  );
  $secret = get_option('derma_crm_push_secret', '');
  if ($secret) {
    $headers['X-Derma-Signature'] = 'sha256=' . hash_hmac('sha256', $body, $secret);
  }
  $res = wp_remote_post(DERMA_CRM_APP . '/api/ingest/woo/event?key=' . rawurlencode(DERMA_CRM_KEY), array(
    'timeout'             => 8,
    'blocking'            => true,
    'redirection'         => 0,
    'limit_response_size' => 65536,
    'user-agent'          => 'DermaCRM/' . DERMA_CRM_VERSION . '; ' . home_url(),
    'headers'             => $headers,
    'body'                => $body,
  ));

  if (is_wp_error($res)) {
    derma_crm_retry_delivery($event, $id, $uuid, $attempt, $res->get_error_message(), 0);
    return;
  }
  $code = (int) wp_remote_retrieve_response_code($res);
  if ($code >= 200 && $code < 300) {
    delete_option('derma_crm_last_delivery_error');
    return;
  }
  // 4xx is us, not them: a bad signature, a rejected body, an unknown event. The
  // next identical attempt fails identically, so parking it immediately is both
  // cheaper and more honest than six rounds of the same rejection. 408 and 429
  // are the exceptions — they explicitly mean "try again".
  if ($code >= 400 && $code < 500 && $code !== 408 && $code !== 429) {
    derma_crm_park_delivery($event, $id, $uuid, $attempt, 'HTTP ' . $code . ' (permanent)');
    return;
  }
  $retry_after = 0;
  $ra = wp_remote_retrieve_header($res, 'retry-after');
  if ($ra !== '' && is_numeric($ra)) { $retry_after = (int) $ra; }
  derma_crm_retry_delivery($event, $id, $uuid, $attempt, 'HTTP ' . $code, $retry_after);
}

/** Re-queue with capped exponential backoff, honouring Retry-After when given. */
function derma_crm_retry_delivery($event, $id, $uuid, $attempt, $why, $retry_after) {
  $next = $attempt + 1;
  if ($next >= derma_crm_max_attempts()) {
    derma_crm_park_delivery($event, $id, $uuid, $attempt, $why);
    return;
  }
  $delay = min(300, 10 * pow(2, $attempt));
  if ($retry_after > 0) { $delay = min(3600, $retry_after); }
  derma_crm_enqueue_delivery($event, $id, $uuid, $next, $delay);
}

/**
 * Give up on an event, but leave evidence.
 *
 * A silent drop is what made the old behaviour so hard to notice, so the last
 * failure is kept where the settings page can show it. Bounded to the most
 * recent few: this is a health signal, not a log, and it must never grow into
 * something that bloats wp_options.
 */
function derma_crm_park_delivery($event, $id, $uuid, $attempt, $why) {
  $dead = get_option('derma_crm_dead_events', array());
  if (!is_array($dead)) { $dead = array(); }
  array_unshift($dead, array(
    'event'   => $event,
    'id'      => (int) $id,
    'uuid'    => $uuid,
    'attempt' => (int) $attempt,
    'why'     => (string) $why,
    'at'      => gmdate('c'),
  ));
  $dead = array_slice($dead, 0, 20);
  update_option('derma_crm_dead_events', $dead, false);
  update_option('derma_crm_last_delivery_error', gmdate('c') . ' ' . $event . '#' . (int) $id . ' — ' . $why, false);
}

/** The signed tracking token for the current hour (never the secret itself). */
function derma_crm_track_token_payload($secret) {
  $tb = (int) floor(time() / 3600);
  return array('tt' => $tb, 'ts' => hash_hmac('sha256', 'track:' . $tb, $secret));
}

/** Uncacheable token refresh for the tracker: full-page caches freeze the inline
 * token in the HTML, so the embed re-fetches here (admin-ajax is excluded from
 * page caching by every major cache plugin) when its copy goes stale. Public by
 * design — it returns only the hourly HMAC, which any live page carries anyway. */
function derma_crm_track_token_ajax() {
  nocache_headers();
  $tsec = get_option('derma_crm_push_secret', '');
  if (empty($tsec) || !derma_crm_track_on()) {
    wp_send_json(array());
  }
  wp_send_json(derma_crm_track_token_payload($tsec));
}
add_action('wp_ajax_nopriv_derma_crm_track_token', 'derma_crm_track_token_ajax');
add_action('wp_ajax_derma_crm_track_token', 'derma_crm_track_token_ajax');

/**
 * Health handshake: confirm the CRM is reachable and our key is valid, and
 * register this site (URL, versions, Woo state) so the CRM shows it as connected.
 * Returns the decoded response array, or null if the CRM couldn't be reached.
 */
function derma_crm_health() {
  $body = wp_json_encode(array(
    'site'           => home_url(),
    'wp_version'     => get_bloginfo('version'),
    'plugin_version' => '${cfg.version}',
    'woo'            => class_exists('WooCommerce'),
  ));
  // Sign the check-in once paired. The CRM authenticates this route with the
  // PUBLISHABLE site key (it is embedded in this store's public HTML), so an
  // unsigned check-in proves nothing about who sent it. Only a signed one may
  // arm — or disarm — the CRM's store-write channel. Domain-separated so a
  // signature can never be reused across purposes.
  $headers = array('X-Derma-Key' => DERMA_CRM_KEY, 'Content-Type' => 'application/json');
  $hsecret = get_option('derma_crm_push_secret', '');
  if ($hsecret) {
    $headers['X-Derma-Signature'] = 'sha256=' . hash_hmac('sha256', 'derma:health:v1:' . $body, $hsecret);
  }
  $res = wp_remote_post(DERMA_CRM_APP . '/api/connectors/wordpress/health', array(
    'timeout' => 6,
    'headers' => $headers,
    'body'    => $body,
  ));
  if (is_wp_error($res) || (int) wp_remote_retrieve_response_code($res) !== 200) { return null; }
  $data = json_decode(wp_remote_retrieve_body($res), true);
  // Trust-on-first-use pairing: the CRM hands us the HMAC signing secret exactly
  // once. Keep it in an option (survives plugin self-updates) to sign push events.
  if (is_array($data) && !empty($data['push_secret'])) {
    // autoload = false. Omitting it makes a NEW option autoload, which would load
    // this HMAC signing secret into memory on every single request the site
    // serves — every uncached front-end pageview included — for a value only the
    // push/command paths ever read. Every other option here already passes false;
    // this one was the omission. The health cron rewrites it on its next tick, so
    // already-paired stores are corrected without anyone re-pairing.
    update_option('derma_crm_push_secret', $data['push_secret'], false);
  }
  return is_array($data) ? $data : null;
}

/**
 * Inbound signed command channel (ADR 0026) — the ONE place the CRM may MUTATE
 * this store. Everything else the CRM does is read-only over the Woo REST API.
 * A command is accepted only when HMAC-signed with the paired secret and runs
 * natively inside WooCommerce here, so the CRM never holds a Woo write credential.
 */
add_action('rest_api_init', function () {
  register_rest_route('derma-crm/v1', '/order', array(
    'methods'             => 'POST',
    'callback'            => 'derma_crm_create_order',
    'permission_callback' => 'derma_crm_verify_signature',
  ));
  register_rest_route('derma-crm/v1', '/order/price', array(
    'methods'             => 'POST',
    'callback'            => 'derma_crm_price_order',
    'permission_callback' => 'derma_crm_verify_price_signature',
  ));
});

/**
 * Fail-closed HMAC verification of an inbound command. Rejects when no secret is
 * paired (the opposite of the outbound push, which may go unsigned before
 * pairing) — a store write must NEVER be accepted unauthenticated. Secret read
 * from a WP option, never baked into the plugin file.
 *
 * Domain-separated: the signed message is the purpose tag 'derma:create_order:v1:'
 * PLUS the raw body — never the bare body. This is deliberate: the plugin also
 * serves a PUBLIC hourly tracking token (hash_hmac over 'track:'<hour> with the
 * same secret); without a tag, that public token would be a valid signature for
 * a body of 'track:'<hour>, letting an unauthenticated caller satisfy this write
 * gate. The tag makes the two message spaces disjoint.
 */
function derma_crm_verify_signature($request) {
  return derma_crm_verify_tagged($request, 'derma:create_order:v1:');
}

/** Pricing is a different message space from ordering: a signature captured for
 * one must never authorise the other. */
function derma_crm_verify_price_signature($request) {
  return derma_crm_verify_tagged($request, 'derma:price_order:v1:');
}

function derma_crm_verify_tagged($request, $tag) {
  $secret = get_option('derma_crm_push_secret', '');
  if (empty($secret)) { return false; }
  $sig = $request->get_header('x_derma_signature');
  if (empty($sig)) { return false; }
  $expected = 'sha256=' . hash_hmac('sha256', $tag . $request->get_body(), $secret);
  return hash_equals($expected, $sig);
}

/**
 * Ask the CRM whether store writes are enabled right now — the real-time
 * kill-switch consulted before every create-order. Fail-closed: an unreachable /
 * non-200 / missing-flag response returns false, so a write is refused unless the
 * CRM's answer is an explicit "yes".
 */
function derma_crm_writes_enabled() {
  $res = wp_remote_get(DERMA_CRM_APP . '/api/connectors/wordpress/write-status?key=' . rawurlencode(DERMA_CRM_KEY), array('timeout' => 5));
  if (is_wp_error($res) || (int) wp_remote_retrieve_response_code($res) !== 200) { return false; }
  $data = json_decode(wp_remote_retrieve_body($res), true);
  return is_array($data) && !empty($data['write_enabled']);
}

/**
 * Create (or reuse) a native PENDING order for a CRM draft and return its pay-link.
 * Prices are authoritative from the store catalogue — the CRM sends only product
 * ids + quantities, never a price. HPOS-safe (wc_create_order / wc_get_order).
 */
function derma_crm_create_order($request) {
  if (!class_exists('WooCommerce') || !function_exists('wc_create_order')) {
    return new WP_Error('woo_inactive', 'WooCommerce is not active', array('status' => 400));
  }
  // Real-time kill-switch: ask the CRM whether store writes are enabled RIGHT NOW.
  // A valid signature is necessary but not sufficient — an admin can disable writes
  // in the CRM and this route stops creating orders on the next attempt, even for a
  // correctly-signed request. Fail-closed: if the CRM can't be reached, refuse.
  if (!derma_crm_writes_enabled()) {
    return new WP_Error('write_disabled', 'Store writes are disabled in the CRM', array('status' => 403));
  }
  $body = json_decode($request->get_body(), true);
  if (!is_array($body)) { return new WP_Error('bad_request', 'Invalid body', array('status' => 400)); }
  // Replay guard: the signed command carries its send time (unix seconds). Reject
  // anything missing it or older than 5 minutes, so a captured signed request has
  // only a brief window (defence-in-depth on top of the per-draft idempotency).
  $ts = isset($body['_ts']) ? (int) $body['_ts'] : 0;
  if ($ts <= 0 || abs(time() - $ts) > 300) {
    return new WP_Error('stale_command', 'Command timestamp missing or too old', array('status' => 403));
  }
  $draft_id = isset($body['draftId']) ? (int) $body['draftId'] : 0;

  // Idempotency FIRST, before anything can fail. Reuse the order already created
  // for this draft rather than making a duplicate. NB: wc_get_orders does NOT
  // honor top-level meta_key/meta_value — that silently matches the NEWEST order
  // and would hand back a stranger's pay-link. We filter by meta the supported way
  // (our get_orders_query filter for the classic store; meta_query for HPOS) AND
  // post-verify the returned order's meta really matches, so an unrelated order
  // can never be reused even if a backend ignored the filter.
  //
  // This runs BEFORE line resolution deliberately: if a product on the quote has
  // since been deleted, an already-created order must still be returned as reused.
  // Failing with a 4xx here would tell the CRM "nothing was created" and release
  // the draft — leaving a real, payable order with no CRM record behind it.
  $order = null;
  if ($draft_id) {
    $existing = wc_get_orders(array(
      'limit'          => 1,
      'return'         => 'ids',
      'derma_draft_id' => (string) $draft_id,
      'meta_query'     => array(array('key' => '_derma_draft_id', 'value' => (string) $draft_id)),
    ));
    if (!empty($existing)) {
      $eo = wc_get_order($existing[0]);
      if ($eo && (string) $eo->get_meta('_derma_draft_id') === (string) $draft_id) {
        // Resume ONLY an order this plugin version created and left unfinished,
        // and only while it is still untouched (pending). Absent meta means "built
        // by an older plugin", NOT "half-built": treating it as resumable would
        // delete the customer's quoted lines and reprice the order at today's
        // catalogue prices — on an order they may already have paid.
        $resumable = $eo->get_meta('_derma_build_v') !== ''
          && $eo->get_meta('_derma_build_done') !== 'yes'
          && $eo->get_status() === 'pending';
        if (!$resumable) {
          return array('order_id' => $eo->get_id(), 'order_number' => $eo->get_order_number(), 'pay_url' => $eo->get_checkout_payment_url(), 'reused' => true);
        }
        $order = $eo;
        foreach ($order->get_items() as $item_id => $item) { $order->remove_item($item_id); }
      }
    }
  }

  // Resolve EVERY requested line before building. A product deleted or trashed in
  // the store since the quote was built must fail the whole command, never be
  // silently dropped: a partially-filled order would hand the customer a pay-link
  // that charges less than the quote they were given (or, if every line is stale,
  // an empty order). The CRM refuses mixed custom-line drafts for the same reason.
  $lines = array();
  if (!empty($body['items']) && is_array($body['items'])) {
    foreach ($body['items'] as $it) {
      $pid = isset($it['product_id']) ? (int) $it['product_id'] : 0;
      $vid = isset($it['variation_id']) ? (int) $it['variation_id'] : 0;
      $qty = isset($it['quantity']) ? max(1, (int) $it['quantity']) : 1;
      $prod = $vid ? wc_get_product($vid) : ($pid ? wc_get_product($pid) : null);
      // The store's OWN answer to "would you sell this?", not merely "does it
      // exist?". The gate used to be a status === 'trash' check alone, which accepted
      // draft, pending, private and scheduled products, anything out of stock
      // with backorders off, and — worst — products with no price.
      //
      // A retired product is usually hidden by setting it to Draft and clearing
      // the price, because trashing it would break past orders. add_product()
      // then stores a subtotal of 0 for it, calculate_totals() produces a £0.00
      // order, and the customer gets a pay-link that settles for nothing. Out of
      // stock is the same class of problem in the other direction: an order set
      // to processing reduces stock and drives inventory negative.
      //
      // The price route on this same plugin already demands a published
      // refuses anything the cart won't take, so the two routes disagreed about
      // one catalogue and only the weaker one could create a real payable order.
      // Read-only product reads — no Woo REST write, no change to ADR-0026.
      $sellable = $prod
        && $prod->get_status() === 'publish'
        && $prod->is_purchasable()
        && $prod->is_in_stock()
        && $prod->has_enough_stock($qty);
      if (!$sellable) {
        // A half-built order for this draft already exists, so this is NOT a
        // clean "nothing happened" rejection — answer 503 so the CRM keeps the
        // draft claimed and points the operator at the store, rather than 409,
        // which would release the draft and orphan that order.
        if ($order) {
          return new WP_Error('unknown_product_partial', 'Product ' . ($vid ? $vid : $pid) . ' is unavailable and order ' . $order->get_id() . ' for this quote is incomplete — resolve it in the store', array('status' => 503, 'order_id' => $order->get_id()));
        }
        return new WP_Error('unknown_product', 'Product ' . ($vid ? $vid : $pid) . ' is no longer available in the store', array('status' => 409));
      }
      $lines[] = array('product' => $prod, 'qty' => $qty);
    }
  }
  if (empty($lines)) {
    return new WP_Error('no_items', 'No purchasable lines in this command', array('status' => 400));
  }

  // Operator-chosen final status, validated against a small create-time allow
  // list — default 'pending' (awaiting payment → the pay-link matters). An unknown
  // or non-allowed status falls back to 'pending' rather than trusting the input.
  $allowed_status = array('pending', 'on-hold', 'processing', 'completed');
  $status = (isset($body['status']) && in_array($body['status'], $allowed_status, true)) ? $body['status'] : 'pending';

  if (!$order) {
    // Always create as PENDING and transition at the very end. Creating directly
    // in a final status fires the status-transition hooks while the order is still
    // empty: core marks it stock-reduced without decrementing anything (so the
    // lines added afterwards never reduce inventory) and generates the customer
    // email before there is a recipient to send it to.
    $order = wc_create_order(array('status' => 'pending'));
    if (is_wp_error($order)) { return $order; }
    // Stamp the draft id AND a build marker, then persist immediately, so an
    // interruption anywhere below leaves an order this draft can find and safely
    // resume. The marker is what makes "unfinished" positively identifiable —
    // absent meta means an older plugin built it, which must never be rebuilt.
    if ($draft_id) {
      $order->update_meta_data('_derma_draft_id', (string) $draft_id);
      $order->update_meta_data('_derma_build_v', DERMA_CRM_VERSION);
      $order->save();
    }
  }

  $email = isset($body['email']) ? sanitize_email($body['email']) : '';
  if ($email) {
    $user = get_user_by('email', $email);
    if ($user) { $order->set_customer_id($user->ID); }
    $order->set_billing_email($email);
  }
  if (!empty($body['billing']) && is_array($body['billing']))   { $order->set_address($body['billing'], 'billing'); }
  if (!empty($body['shipping']) && is_array($body['shipping'])) { $order->set_address($body['shipping'], 'shipping'); }

  foreach ($lines as $line) { $order->add_product($line['product'], $line['qty']); }

  // Clear any existing coupon FIRST, unconditionally — exactly like the delivery
  // line below, and for the same reason: get_items() defaults to line items only,
  // so the resume path above leaves coupon items untouched.
  //
  // Leaving one is not merely untidy, it silently overcharges. WooCommerce
  // refuses to apply a code that is already on the order ("Coupon code already
  // applied!") and reports that as a WP_Error RETURN VALUE, not a throw — so the
  // try/catch never sees it. calculate_totals() then derives discount_total from
  // subtotal minus total, and add_product() sets those equal on every fresh line,
  // so the discount collapses to zero while the order still RENDERS the stale
  // coupon line. The customer sees "SAVE20 −£100" on an order whose pay-link
  // charges the full £500.
  //
  // remove_coupon(code), not remove_item(id): applying a coupon to an order
  // increments its usage count, so dropping the item without decrementing would
  // burn a use on every retry and could exhaust a single-use code.
  foreach ($order->get_items('coupon') as $c_item) { $order->remove_coupon($c_item->get_code()); }
  if (!empty($body['coupon'])) {
    // Throwable, not Exception: an invalid coupon must never fatal the build and
    // strand a half-created order (WC and third-party coupon code can throw Error).
    try {
      $applied = $order->apply_coupon(sanitize_text_field($body['coupon']));
      // A rejected coupon is a WP_Error return, not an exception. Record it on
      // the order rather than discarding it: the operator quoted a discount, and
      // an order that quietly charges full price must at least say why.
      if (is_wp_error($applied)) {
        $order->add_order_note('Derma CRM: coupon "' . sanitize_text_field($body['coupon']) . '" was not applied — ' . $applied->get_error_message());
      }
    } catch (Throwable $e) { /* invalid coupon — skip */ }
  }

  // Delivery. We still do NOT *rate* shipping here — a REST request has no cart
  // or session, so calling shipping methods can fatal (cart-dependent methods
  // dereference a null WC()->cart) or mis-rate an address-less package against
  // the Rest-of-World zone. Instead the CRM sends an explicit line the operator
  // chose from THIS store's own configured rates, and we add it verbatim. Adding
  // an item is cartless and cannot fail that way. Without it the customer's
  // pay-link would silently charge for goods alone.
  // Clear any existing delivery line FIRST, unconditionally. get_items() defaults
  // to line items only, so the resume path above leaves shipping untouched — and
  // a retry of a quote whose delivery was removed (or changed) would otherwise
  // keep charging the old amount, or stack a second one.
  foreach ($order->get_items('shipping') as $ship_item_id => $ship_item) { $order->remove_item($ship_item_id); }
  if (!empty($body['shipping_line']) && is_array($body['shipping_line'])) {
    $sl_label = isset($body['shipping_line']['label']) ? sanitize_text_field($body['shipping_line']['label']) : '';
    $sl_cost  = isset($body['shipping_line']['cost']) ? (float) $body['shipping_line']['cost'] : -1;
    if ($sl_label !== '' && $sl_cost >= 0) {
      $ship = new WC_Order_Item_Shipping();
      $ship->set_method_title($sl_label);
      $ship->set_total($sl_cost);
      $order->add_item($ship);
    }
  }

  // Tax is left ENTIRELY to WooCommerce: calculate_totals() below computes it
  // from the store's own tax settings against the address set above (falling back
  // to the store base address when the quote carries none).
  if (!empty($body['customer_note'])) { $order->set_customer_note(sanitize_textarea_field($body['customer_note'])); }
  $order->calculate_totals();
  $order->update_meta_data('_derma_build_done', 'yes');
  $order->save();

  // Now that the order is complete, move it to the requested status so stock
  // reduction and the customer notification fire against real lines and a real
  // recipient.
  if ($status !== 'pending') {
    $order->update_status($status, 'Created from a Derma CRM quote.');
  }

  return array(
    'order_id'     => $order->get_id(),
    'order_number' => $order->get_order_number(),
    'pay_url'      => $order->get_checkout_payment_url(),
    'reused'       => false,
  );
}

/** Let wc_get_orders(array('derma_draft_id' => N)) filter by our order meta on
 * the classic (CPT) order store. HPOS honors the meta_query arg we also pass,
 * so the idempotency lookup works under both storages. */
add_filter('woocommerce_order_data_store_cpt_get_orders_query', function ($query, $query_vars) {
  if (!empty($query_vars['derma_draft_id'])) {
    $query['meta_query'][] = array('key' => '_derma_draft_id', 'value' => (string) $query_vars['derma_draft_id']);
  }
  return $query;
}, 10, 2);

/** (1) Webhooks — push: send changes to the CRM the moment they happen. Orders
 * push a signed { event, id } so the CRM pulls that exact order in seconds;
 * products (low-volume) still nudge a pull. */
add_action('init', function () {
  if (!derma_crm_webhooks_on()) { return; }

  // NAMED BY WHAT HAPPENED, not merely "something changed". Every order hook used
  // to push the single name 'order.updated', which told the CRM to re-pull but
  // threw away the one thing an automation needs to act on — whether this was a
  // first order, a payment, a cancellation or a refund. The id and the pull are
  // unchanged (the CRM still fetches the authoritative record and never trusts a
  // pushed payload); only the name got more honest.
  $push_order = function ($order_id) { derma_crm_push_event('order.updated', $order_id); };
  add_action('woocommerce_new_order',            function ($order_id) { derma_crm_push_event('order.created', $order_id); }, 10, 1);
  add_action('woocommerce_update_order',         $push_order, 10, 1);
  // status_changed carries from/to, so it can say which transition this was. The
  // terminal states each get their own name because they are the ones worth
  // triggering on; anything else stays a generic status change.
  add_action('woocommerce_order_status_changed', function ($order_id, $from, $to) {
    $map = array(
      'processing' => 'order.paid',
      'completed'  => 'order.completed',
      'cancelled'  => 'order.cancelled',
      'refunded'   => 'order.refunded',
      'failed'     => 'order.failed',
      'on-hold'    => 'order.on_hold',
    );
    $name = isset($map[$to]) ? $map[$to] : 'order.status_changed';
    derma_crm_push_event($name, $order_id);
  }, 10, 3);
  // A partial refund never changes the order status, so without this the money
  // leaving is invisible until the next full pull.
  add_action('woocommerce_order_refunded',       function ($order_id) { derma_crm_push_event('order.refunded', $order_id); }, 10, 1);

  // An order LEAVING the store. Nothing pushed this before, so a trashed or
  // deleted order kept counting toward revenue in the CRM until a reconcile
  // noticed it was gone. The CRM's pull 404s and marks it absent — which is the
  // correct outcome, it just needed telling.
  add_action('woocommerce_trash_order',          function ($order_id) { derma_crm_push_event('order.deleted', $order_id); }, 10, 1);
  add_action('woocommerce_delete_order',         function ($order_id) { derma_crm_push_event('order.deleted', $order_id); }, 10, 1);
  add_action('untrashed_post',                   function ($post_id) {
    if (get_post_type($post_id) === 'shop_order') { derma_crm_push_event('order.updated', $post_id); }
  }, 10, 1);

  add_action('woocommerce_new_product',          'derma_crm_ping');
  add_action('woocommerce_update_product',       'derma_crm_ping');

  // New customer accounts (registration): the WooCommerce-specific hook plus the
  // WP-core fallback. The CRM filters to genuine shoppers (role=customer) on pull.
  $push_customer = function ($user_id) { derma_crm_push_event('customer.created', $user_id); };
  add_action('woocommerce_created_customer',     $push_customer, 10, 1);
  add_action('user_register',                    $push_customer, 10, 1);
  // A changed email or address matters as much as a new account — it is how a
  // contact record goes stale without anyone noticing.
  add_action('woocommerce_update_customer',      function ($user_id) { derma_crm_push_event('customer.updated', $user_id); }, 10, 1);
});

/** (2) Incremental REST sync — poll: a 15-minute WP-cron safety net, kept in
 * step with the toggle on every load (self-healing, no activation dance). */
add_filter('cron_schedules', function ($s) {
  $s['derma_crm_15min'] = array('interval' => 900, 'display' => 'Every 15 minutes (Derma CRM)');
  return $s;
});
add_action('derma_crm_sync_cron', 'derma_crm_ping');
add_action('init', function () {
  $scheduled = (bool) wp_next_scheduled('derma_crm_sync_cron');
  if (derma_crm_sync_on() && !$scheduled) {
    wp_schedule_event(time() + 60, 'derma_crm_15min', 'derma_crm_sync_cron');
  } elseif (!derma_crm_sync_on() && $scheduled) {
    wp_clear_scheduled_hook('derma_crm_sync_cron');
  }
});

/** (2b) Signed check-in — the CRM's store-write channel refuses to command a store
 * that hasn't recently PROVED it is alive and paired. Nothing else re-checks in
 * (the sync ping doesn't, and the settings page is only visited occasionally), so
 * without this cron the write feature would sit permanently "stale". Independent
 * of the sync toggle: it is about liveness, not data. */
add_action('derma_crm_health_cron', 'derma_crm_health');
add_action('init', function () {
  if (!wp_next_scheduled('derma_crm_health_cron')) {
    wp_schedule_event(time() + 120, 'derma_crm_15min', 'derma_crm_health_cron');
  }
});
// Pair on activation: the health handshake stores the HMAC push secret so order
// pushes are signed from the first order (before anyone opens the settings page).
register_activation_hook(__FILE__, 'derma_crm_health');
register_deactivation_hook(__FILE__, function () {
  wp_clear_scheduled_hook('derma_crm_sync_cron');
  wp_clear_scheduled_hook('derma_crm_health_cron');
  // The one-shot jobs too. A queued delivery or ping that fires after the plugin
  // is switched off has no handler registered, so WP-Cron retries a dead hook on
  // every request until something clears it.
  wp_clear_scheduled_hook('derma_crm_ping_job');
  wp_clear_scheduled_hook('derma_crm_deliver');
  if (function_exists('as_unschedule_all_actions')) {
    as_unschedule_all_actions('derma_crm_ping_job', array(), 'derma-crm');
    as_unschedule_all_actions('derma_crm_deliver', array(), 'derma-crm');
  }
});

/**
 * Leave nothing behind when the site owner removes the plugin.
 *
 * Deactivation is reversible and deliberately keeps the pairing, so the store
 * reconnects without a re-pair. Uninstall is the opposite: the owner has said
 * remove it. Until now the HMAC signing secret stayed in wp_options forever after
 * that, which is a credential outliving the thing it authenticated — and a
 * re-install then paired against a stale secret instead of a fresh handshake.
 *
 * register_uninstall_hook rather than uninstall.php because this plugin ships as
 * a single generated file (see the zip builder), so there is no second file to
 * put at the plugin root.
 *
 * Anything this plugin WRITES belongs in this list. The characterization test
 * derives the expected list from the generated source, so a new option added
 * without a matching delete fails the build rather than quietly accumulating.
 */
function derma_crm_uninstall() {
  delete_option('derma_crm_push_secret');
  delete_option('derma_crm_dead_events');
  delete_option('derma_crm_last_ping_error');
  delete_option('derma_crm_last_delivery_error');
  delete_transient('derma_crm_ping_lock');
  wp_clear_scheduled_hook('derma_crm_sync_cron');
  wp_clear_scheduled_hook('derma_crm_health_cron');
  wp_clear_scheduled_hook('derma_crm_ping_job');
  wp_clear_scheduled_hook('derma_crm_deliver');
  if (function_exists('as_unschedule_all_actions')) {
    as_unschedule_all_actions('derma_crm_ping_job', array(), 'derma-crm');
    as_unschedule_all_actions('derma_crm_deliver', array(), 'derma-crm');
  }
}
register_uninstall_hook(__FILE__, 'derma_crm_uninstall');

/** Inject the CRM embed scripts before </body>. */
add_action('wp_footer', function () {
  $app = DERMA_CRM_APP;
  $key = esc_attr(DERMA_CRM_KEY);
  if (derma_crm_chat_on()) {
    echo '<script src="' . esc_url($app . '/api/widget/embed') . '" data-key="' . $key . '" async></script>' . "\\n";
  }
  if (derma_crm_track_on()) {
    // Tell the CRM who's browsing when a shop user is logged in, so presence can
    // be aligned to their CRM contact (the embed reads window.__dermaCrmUser).
    $cu = wp_get_current_user();
    if ($cu && $cu->exists()) {
      echo '<script>window.__dermaCrmUser=' . wp_json_encode(array('email' => $cu->user_email, 'name' => $cu->display_name, 'id' => $cu->ID)) . ';</script>' . "\\n";
    }
    // Authoritative WooCommerce context for the tracker — real product id/price/
    // currency, the live cart total, and the completed order — so events don't rely
    // on fragile DOM/URL scraping. All WC-native (HPOS-safe).
    if (function_exists('is_product') && is_product()) {
      $dp = wc_get_product(get_the_ID());
      if ($dp) {
        echo '<script>window.__dermaCrmProduct=' . wp_json_encode(array('id' => $dp->get_id(), 'name' => $dp->get_name(), 'price' => $dp->get_price(), 'currency' => get_woocommerce_currency())) . ';</script>' . "\\n";
      }
    }
    if (function_exists('WC') && WC() && WC()->cart) {
      echo '<script>window.dermaCartTotal=' . wp_json_encode((float) WC()->cart->get_total('edit')) . ';</script>' . "\\n";
    }
    if (function_exists('is_order_received_page') && is_order_received_page()) {
      $doid = absint(get_query_var('order-received'));
      $dorder = $doid ? wc_get_order($doid) : null;
      // AUTHORISE before emitting. is_order_received_page() is a PAGE predicate,
      // not an access check — it tests the checkout page id and the query string
      // only, and never looks at the key. WooCommerce guards this same data with
      // hash_equals() against the order key, and when that fails it renders
      // "Invalid order." at HTTP 200 — so wp_footer still fires and this block
      // still runs. Without the key check, walking /checkout/order-received/<n>/
      // returned every customer's billing email, order total and line items to an
      // anonymous visitor, enumerable by id.
      $dkey = isset($_GET['key']) ? sanitize_text_field(wp_unslash($_GET['key'])) : '';
      if ($dorder && $dkey !== '' && hash_equals($dorder->get_order_key(), $dkey)) {
        $ditems = array();
        foreach ($dorder->get_items() as $di) {
          $ditems[] = array('product_id' => $di->get_product_id(), 'qty' => $di->get_quantity(), 'total' => $di->get_total());
        }
        echo '<script>window.__dermaCrmOrder=' . wp_json_encode(array('id' => $dorder->get_id(), 'total' => $dorder->get_total(), 'currency' => $dorder->get_currency(), 'email' => $dorder->get_billing_email(), 'items' => $ditems)) . ';</script>' . "\\n";
      }
    }
    // Signed tracking token: an hourly-rotating HMAC over the paired push secret
    // (server-side only — never the secret itself). The embed echoes it on every
    // event. NOTE: this inline copy is frozen by full-page caches (WP Rocket,
    // LiteSpeed, Varnish, Cloudflare APO…) — the embed detects a stale bucket
    // and refreshes via the uncacheable admin-ajax endpoint below, so cached
    // pages and long-lived tabs keep sending valid tokens.
    $tsec = get_option('derma_crm_push_secret', '');
    if (!empty($tsec)) {
      echo '<script>window.__dermaCrmTrack=' . wp_json_encode(derma_crm_track_token_payload($tsec)) . ';</script>' . "\\n";
    }
    echo '<script src="' . esc_url($app . '/api/track/embed') . '" data-key="' . $key . '" async></script>' . "\\n";
  }
  if (derma_crm_push_on()) {
    echo '<script src="' . esc_url($app . '/api/push/embed') . '" data-sw="/derma-push-sw.js" async></script>' . "\\n";
  }
});

/**
 * Serve the push service worker from the site root (SW scope requires same
 * origin). It simply imports the CRM's worker, so push logic stays up to date.
 */
add_action('init', function () {
  $path = strtok($_SERVER['REQUEST_URI'], '?');
  if ($path === '/derma-push-sw.js') {
    if (!derma_crm_push_on()) { status_header(404); exit; }
    header('Content-Type: application/javascript; charset=utf-8');
    header('Service-Worker-Allowed: /');
    echo "importScripts('" . esc_url_raw(DERMA_CRM_APP . '/api/push/sw.js') . "');";
    exit;
  }
});

/**
 * Self-update from the CRM: WordPress checks the CRM for a newer plugin build and
 * offers a one-click update from the site's own Plugins screen — no re-download.
 */
/**
 * Price a would-be order and CREATE NOTHING.
 *
 * The CRM can only ever estimate: it doesn't know this store's tax rules, and it
 * can't evaluate a coupon. Rather than reimplement WooCommerce's pricing badly,
 * it asks WooCommerce. This runs the store's own cart maths over the same lines
 * the order would carry, reads the numbers, and empties the cart again. No order
 * row, no post, no meta — so it is outside ADR 0026's write path entirely and
 * needs no write kill-switch.
 *
 * Shipping is NOT rated here, for the same reason the create path refuses to:
 * a REST request has no real cart session, and cart-dependent shipping methods
 * can fatal on one. woocommerce_cart_needs_shipping is filtered off for the
 * duration, and the delivery the operator picked is taxed on its own with
 * WC_Tax against the customer's address.
 */
function derma_crm_price_order($request) {
  if (!class_exists('WooCommerce')) {
    return new WP_Error('woo_inactive', 'WooCommerce is not active', array('status' => 400));
  }
  if (!function_exists('wc_load_cart')) {
    return new WP_Error('no_cart', 'This WooCommerce version is too old to price an order', array('status' => 400));
  }
  $body = json_decode($request->get_body(), true);
  if (!is_array($body)) { return new WP_Error('bad_request', 'Invalid body', array('status' => 400)); }
  $ts = isset($body['_ts']) ? (int) $body['_ts'] : 0;
  if ($ts <= 0 || abs(time() - $ts) > 300) {
    return new WP_Error('stale_command', 'Command timestamp missing or too old', array('status' => 403));
  }

  $lines = array();
  if (!empty($body['items']) && is_array($body['items'])) {
    foreach ($body['items'] as $it) {
      $pid = isset($it['product_id']) ? (int) $it['product_id'] : 0;
      $vid = isset($it['variation_id']) ? (int) $it['variation_id'] : 0;
      $qty = isset($it['quantity']) ? max(1, (int) $it['quantity']) : 1;
      $prod = $vid ? wc_get_product($vid) : ($pid ? wc_get_product($pid) : null);
      // Only a PUBLISHED product may be priced. Without this, the route answers
      // for drafts and private products too, which turns it into a way to probe
      // whether a given id exists and what it costs before the store publishes it.
      if (!$prod || $prod->get_status() !== 'publish') {
        return new WP_Error('unknown_product', 'A product in this order is not available', array('status' => 409));
      }
      $lines[] = array('id' => $pid ? $pid : $vid, 'vid' => $vid, 'qty' => $qty);
    }
  }
  if (empty($lines)) { return new WP_Error('no_items', 'Nothing to price', array('status' => 400)); }

  // Shipping rating is opt-in per request. Asked for, we let WooCommerce rate the
  // real address; not asked for, we keep it switched off so a cart-dependent
  // shipping method can never be reached at all.
  $want_rates = !empty($body['rate_shipping']);
  if (!$want_rates) { add_filter('woocommerce_cart_needs_shipping', '__return_false', 99); }
  $out = null;
  $fail = null;
  $shipping_options = array();
  $shipping_rated = false;
  try {
    wc_load_cart();
    $cart = WC()->cart;
    if (!$cart) { throw new Exception('The store could not open a cart to price this'); }
    $cart->empty_cart(false);

    // Tax follows the customer when we know where they are, exactly as it would
    // at checkout; without an address the store's own base address applies.
    // Price AS the customer where we know them. Coupons carry per-customer
    // restrictions and usage limits, and role/customer pricing plugins filter
    // get_price() by the current user — priced anonymously, the store can return
    // the opposite verdict on a coupon, or retail pricing for a trade account.
    $cust_email = isset($body['email']) ? sanitize_email($body['email']) : '';
    if ($cust_email) {
      WC()->customer->set_billing_email($cust_email);
      $cust_user = get_user_by('email', $cust_email);
      if ($cust_user) { WC()->customer->set_id($cust_user->ID); }
    }

    $addr = (!empty($body['shipping']) && is_array($body['shipping'])) ? $body['shipping'] : array();
    if (!empty($addr['country'])) {
      $country  = sanitize_text_field($addr['country']);
      $state    = isset($addr['state']) ? sanitize_text_field($addr['state']) : '';
      $postcode = isset($addr['postcode']) ? sanitize_text_field($addr['postcode']) : '';
      $city     = isset($addr['city']) ? sanitize_text_field($addr['city']) : '';
      WC()->customer->set_shipping_location($country, $state, $postcode, $city);
      WC()->customer->set_billing_location($country, $state, $postcode, $city);
    }

    $want_qty = 0;
    foreach ($lines as $l) {
      // A product the store refuses to sell (out of stock, not purchasable) must
      // surface now — quoting a price for something the customer cannot buy is
      // worse than saying so before the order is created.
      $added = $cart->add_to_cart($l['id'], $l['qty'], $l['vid']);
      if (!$added) { throw new Exception('not_purchasable'); }
      $want_qty += $l['qty'];
    }
    // The cart can silently CLAMP a quantity — "sold individually" forces 1, and
    // stock limits cap the rest. The order the store builds would then carry a
    // different quantity from the one priced here, so the totals below are not
    // comparable to the quote and the operator has to be told.
    $quantity_adjusted = ((int) $cart->get_cart_contents_count() !== (int) $want_qty);

    $coupon_applied = false;
    if (!empty($body['coupon'])) {
      try { $coupon_applied = (bool) $cart->apply_coupon(sanitize_text_field($body['coupon'])); } catch (Throwable $e) { $coupon_applied = false; }
    }
    // Ask the store what delivery ACTUALLY costs for this address.
    //
    // Until now the operator picked from the store's statically configured rates
    // and that label+amount was relayed verbatim onto the order — so picking
    // "Standard" for a customer in a surcharged zone charged them the standard
    // price. WooCommerce is the only thing that knows which zone an address
    // falls in, what the cart weighs, and whether free-shipping thresholds or
    // coupons apply, so we ask it.
    //
    // Isolated in its own try/catch: third-party shipping methods are the most
    // front-end-assuming code in a typical store, and one of them throwing must
    // degrade this to "no options offered" — never break the price response the
    // operator is waiting on.
    if ($want_rates) {
      try {
        $cart->calculate_shipping();
        $packages = WC()->shipping() ? WC()->shipping()->get_packages() : array();
        foreach ($packages as $pkg) {
          if (empty($pkg['rates']) || !is_array($pkg['rates'])) { continue; }
          foreach ($pkg['rates'] as $rate_id => $rate) {
            $cost = (float) $rate->get_cost();
            $shipping_options[] = array(
              'id'    => (string) $rate_id,
              'label' => wp_strip_all_tags((string) $rate->get_label()),
              'cost'  => round($cost, 2),
              // The rate's OWN tax, not a re-derivation: a method may be
              // zero-rated or use a different tax class from the goods.
              'tax'   => round(array_sum((array) $rate->get_taxes()), 2),
            );
          }
        }
        $shipping_rated = true;
      } catch (Throwable $e) {
        $shipping_options = array();
        $shipping_rated = false;
      }
    }

    $cart->calculate_totals();

    $goods_ex     = (float) $cart->get_subtotal();
    $goods_tax    = (float) $cart->get_subtotal_tax();
    $discount_ex  = (float) $cart->get_discount_total();
    $discount_tax = (float) $cart->get_discount_tax();
    $goods_total  = (float) $cart->get_total('edit'); // after discount, incl tax, no shipping
    $goods_tax_net = (float) $cart->get_total_tax();

    $ship_cost = 0.0;
    $ship_tax  = 0.0;
    if (!empty($body['shipping_line']) && is_array($body['shipping_line'])) {
      $ship_cost = isset($body['shipping_line']['cost']) ? (float) $body['shipping_line']['cost'] : 0.0;
      if ($ship_cost < 0) { $ship_cost = 0.0; }
      if ($ship_cost > 0 && wc_tax_enabled()) {
        $rates = WC_Tax::get_shipping_tax_rates();
        $taxes = WC_Tax::calc_shipping_tax($ship_cost, $rates);
        $ship_tax = array_sum(is_array($taxes) ? $taxes : array());
      }
    }

    $out = array(
      'currency'           => get_woocommerce_currency(),
      'tax_enabled'        => wc_tax_enabled(),
      'prices_include_tax' => wc_prices_include_tax(),
      'goods'              => round($goods_ex + $goods_tax, 2),
      'discount'           => round($discount_ex + $discount_tax, 2),
      'delivery'           => round($ship_cost, 2),
      'delivery_tax'       => round($ship_tax, 2),
      'tax'                => round($goods_tax_net + $ship_tax, 2),
      'total'              => round($goods_total + $ship_cost + $ship_tax, 2),
      'coupon_applied'     => $coupon_applied,
      'quantity_adjusted'  => $quantity_adjusted,
      // Real, address-specific delivery options. Empty when not asked for, or
      // when the store could not rate them — the CRM then falls back to the
      // statically configured list, which is what it used before.
      'shipping_options'   => $shipping_options,
      'shipping_rated'     => $shipping_rated,
    );
  } catch (Throwable $e) {
    // Keep the reason as a CODE. A raw Throwable message carries filesystem
    // paths and the class names of whatever plugins are installed, and this
    // response is rendered straight into the CRM UI.
    $fail = ($e->getMessage() === 'not_purchasable') ? 'not_purchasable' : 'price_failed';
  }

  // Leave nothing behind, on every path — a cart left populated by a pricing
  // call is a cart some visitor session could inherit.
  if (WC()->cart) { WC()->cart->empty_cart(false); }
  remove_filter('woocommerce_cart_needs_shipping', '__return_false', 99);

  if ($fail !== null) { return new WP_Error($fail, 'The store could not price this order', array('status' => 422)); }
  return $out;
}

function derma_crm_update_info() {
  $res = wp_remote_get(DERMA_CRM_APP . '/api/connectors/wordpress/update?key=' . rawurlencode(DERMA_CRM_KEY), array('timeout' => 6));
  if (is_wp_error($res) || (int) wp_remote_retrieve_response_code($res) !== 200) { return null; }
  $info = json_decode(wp_remote_retrieve_body($res), true);
  return (is_array($info) && !empty($info['version'])) ? $info : null;
}
add_filter('pre_set_site_transient_update_plugins', function ($transient) {
  if (empty($transient) || empty($transient->checked)) { return $transient; }
  $info = derma_crm_update_info();
  if ($info && version_compare($info['version'], DERMA_CRM_VERSION, '>')) {
    $transient->response[DERMA_CRM_BASENAME] = (object) array(
      'slug'        => DERMA_CRM_SLUG,
      'plugin'      => DERMA_CRM_BASENAME,
      'new_version' => $info['version'],
      'package'     => isset($info['download_url']) ? $info['download_url'] : '',
      'url'         => DERMA_CRM_APP,
    );
  }
  return $transient;
});
add_filter('plugins_api', function ($result, $action, $args) {
  if ($action !== 'plugin_information' || empty($args->slug) || $args->slug !== DERMA_CRM_SLUG) { return $result; }
  $info = derma_crm_update_info();
  if (!$info) { return $result; }
  return (object) array(
    'name'          => 'Derma CRM Connector',
    'slug'          => DERMA_CRM_SLUG,
    'version'       => $info['version'],
    'author'        => 'Derma CRM',
    'download_link' => isset($info['download_url']) ? $info['download_url'] : '',
    'sections'      => array('description' => 'Connects this WordPress / WooCommerce site to your Derma CRM — data sync, on-site tracking, live chat, web push and presence.'),
  );
}, 10, 3);

/** Settings screen: toggle features and show connection status. */
add_action('admin_menu', function () {
  add_options_page('Derma CRM', 'Derma CRM', 'manage_options', 'derma-crm', 'derma_crm_settings_page');
});
add_action('admin_init', function () {
  register_setting('derma_crm', 'derma_crm_webhooks');
  register_setting('derma_crm', 'derma_crm_sync');
  register_setting('derma_crm', 'derma_crm_chat');
  register_setting('derma_crm', 'derma_crm_track');
  register_setting('derma_crm', 'derma_crm_push');
});
function derma_crm_settings_page() {
  if (!current_user_can('manage_options')) { return; }
  $masked = '••••' . substr(DERMA_CRM_KEY, -4);
  $woo = class_exists('WooCommerce');
  $health = derma_crm_health();
  ?>
  <div class="wrap">
    <h1>Derma CRM Connector</h1>
    <p>Connected to <code><?php echo esc_html(DERMA_CRM_APP); ?></code> · site key <code><?php echo esc_html($masked); ?></code></p>
    <?php if ($health && !empty($health['ok'])) {
      echo '<div class="notice notice-success inline"><p>&#10003; Reached ' . esc_html(isset($health['product']) ? $health['product'] : 'the CRM') . ' <code>' . esc_html(isset($health['version']) ? $health['version'] : '') . '</code> — this site is registered as connected.</p></div>';
    } else {
      echo '<div class="notice notice-error inline"><p>&#10007; Couldn\\'t reach the CRM at <code>' . esc_html(DERMA_CRM_APP) . '</code>. Check the site is online and the site key matches the one in the CRM.</p></div>';
    } ?>
    <?php if (!$woo) { echo '<div class="notice notice-warning inline"><p>WooCommerce isn\\'t active — the data-sync options below have no effect until it is.</p></div>'; } ?>
    <form method="post" action="options.php">
      <?php settings_fields('derma_crm'); ?>

      <h2 class="title">Data sync</h2>
      <p class="description">How this store sends order &amp; product data to your CRM. The CRM <strong>reads</strong> your shop over the WooCommerce REST API. It can also create a <strong>pending</strong> order on a signed, staff-initiated request (so a customer can pay by link) — nothing else about your shop is ever changed.</p>
      <table class="form-table" role="presentation">
        <tr>
          <th scope="row">Webhooks</th>
          <td>
            <label><input type="checkbox" name="derma_crm_webhooks" value="1" <?php checked(derma_crm_webhooks_on()); ?>> Push orders &amp; registrations to the CRM instantly</label>
            <p class="description">Server-side — each order change and new customer registration is pushed the moment it happens (signed); the CRM then reads that record back over the REST API. Product changes nudge a sync.</p>
          </td>
        </tr>
        <tr>
          <th scope="row">Incremental REST sync</th>
          <td>
            <label><input type="checkbox" name="derma_crm_sync" value="1" <?php checked(derma_crm_sync_on()); ?>> Poll the CRM to pull changes every 15 minutes</label>
            <p class="description">A safety net that catches anything a missed webhook didn't — only new/changed records are pulled.</p>
          </td>
        </tr>
      </table>

      <h2 class="title">On-site scripts</h2>
      <table class="form-table" role="presentation">
        <tr>
          <th scope="row">Tracking &amp; analytics</th>
          <td>
            <label><input type="checkbox" name="derma_crm_track" value="1" <?php checked(derma_crm_track_on()); ?>> Capture on-site &amp; WooCommerce behaviour</label>
            <p class="description">A JavaScript snippet on the storefront sends page, product, cart and checkout events to the CRM.</p>
          </td>
        </tr>
        <tr>
          <th scope="row">Live chat</th>
          <td><label><input type="checkbox" name="derma_crm_chat" value="1" <?php checked(derma_crm_chat_on()); ?>> Show the chat widget on the site</label></td>
        </tr>
        <tr>
          <th scope="row">Web push</th>
          <td><label><input type="checkbox" name="derma_crm_push" value="1" <?php checked(derma_crm_push_on()); ?>> Enable browser push opt-in</label></td>
        </tr>
      </table>
      <?php submit_button(); ?>
    </form>
  </div>
  <?php
}
`;
}

/* ----------------------------- .zip builder ------------------------------ */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** A minimal ZIP with one uncompressed (stored) file at `path`. */
function zipSingleFile(path: string, content: string): Buffer {
  const name = Buffer.from(path, "utf8");
  const data = Buffer.from(content, "utf8");
  const crc = crc32(data);
  const size = data.length;

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); // local file header signature
  local.writeUInt16LE(20, 4); // version needed
  local.writeUInt16LE(0, 6); // flags
  local.writeUInt16LE(0, 8); // compression = store
  local.writeUInt16LE(0, 10); // mod time
  local.writeUInt16LE(0x21, 12); // mod date (valid-ish)
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(size, 18); // compressed size
  local.writeUInt32LE(size, 22); // uncompressed size
  local.writeUInt16LE(name.length, 26);
  local.writeUInt16LE(0, 28); // extra len

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); // central dir signature
  central.writeUInt16LE(20, 4); // version made by
  central.writeUInt16LE(20, 6); // version needed
  central.writeUInt16LE(0, 8); // flags
  central.writeUInt16LE(0, 10); // compression
  central.writeUInt16LE(0, 12); // mod time
  central.writeUInt16LE(0x21, 14); // mod date
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(size, 20);
  central.writeUInt32LE(size, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt16LE(0, 30); // extra len
  central.writeUInt16LE(0, 32); // comment len
  central.writeUInt16LE(0, 34); // disk number
  central.writeUInt16LE(0, 36); // internal attrs
  central.writeUInt32LE(0, 38); // external attrs
  central.writeUInt32LE(0, 42); // local header offset

  const localBlock = Buffer.concat([local, name, data]);
  const centralBlock = Buffer.concat([central, name]);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // end of central dir signature
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // disk with central dir
  eocd.writeUInt16LE(1, 8); // entries this disk
  eocd.writeUInt16LE(1, 10); // total entries
  eocd.writeUInt32LE(centralBlock.length, 12); // central dir size
  eocd.writeUInt32LE(localBlock.length, 16); // central dir offset
  eocd.writeUInt16LE(0, 20); // comment len

  return Buffer.concat([localBlock, centralBlock, eocd]);
}

export function buildWordpressPlugin(cfg: WpPluginConfig): { filename: string; body: Buffer } {
  const php = renderPluginPhp(cfg);
  const body = zipSingleFile(`${SLUG}/${SLUG}.php`, php);
  return { filename: `${SLUG}.zip`, body };
}
