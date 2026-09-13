/**
 * Where the plugin attaches to WordPress: webhooks out, the cron safety net,
 * activation and uninstall, and the embed scripts in the footer.
 */

export const HOOKS_PHP = `/** (1) Webhooks — push: send changes to the CRM the moment they happen. Orders
 * push a signed { event, id } so the CRM pulls that exact order in seconds;
 * products (low-volume) still nudge a pull. */
add_action('init', function () {
  if (!roveki_webhooks_on()) { return; }

  // NAMED BY WHAT HAPPENED, not merely "something changed". Every order hook used
  // to push the single name 'order.updated', which told the CRM to re-pull but
  // threw away the one thing an automation needs to act on — whether this was a
  // first order, a payment, a cancellation or a refund. The id and the pull are
  // unchanged (the CRM still fetches the authoritative record and never trusts a
  // pushed payload); only the name got more honest.
  $push_order = function ($order_id) { roveki_push_event('order.updated', $order_id); };
  add_action('woocommerce_new_order',            function ($order_id) { roveki_push_event('order.created', $order_id); }, 10, 1);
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
    roveki_push_event($name, $order_id);
  }, 10, 3);
  // A partial refund never changes the order status, so without this the money
  // leaving is invisible until the next full pull.
  add_action('woocommerce_order_refunded',       function ($order_id) { roveki_push_event('order.refunded', $order_id); }, 10, 1);

  // An order LEAVING the store. Nothing pushed this before, so a trashed or
  // deleted order kept counting toward revenue in the CRM until a reconcile
  // noticed it was gone. The CRM's pull 404s and marks it absent — which is the
  // correct outcome, it just needed telling.
  add_action('woocommerce_trash_order',          function ($order_id) { roveki_push_event('order.deleted', $order_id); }, 10, 1);
  add_action('woocommerce_delete_order',         function ($order_id) { roveki_push_event('order.deleted', $order_id); }, 10, 1);
  add_action('untrashed_post',                   function ($post_id) {
    if (get_post_type($post_id) === 'shop_order') { roveki_push_event('order.updated', $post_id); }
  }, 10, 1);

  add_action('woocommerce_new_product',          'roveki_ping');
  add_action('woocommerce_update_product',       'roveki_ping');

  // New customer accounts (registration): the WooCommerce-specific hook plus the
  // WP-core fallback. The CRM filters to genuine shoppers (role=customer) on pull.
  $push_customer = function ($user_id) { roveki_push_event('customer.created', $user_id); };
  add_action('woocommerce_created_customer',     $push_customer, 10, 1);
  add_action('user_register',                    $push_customer, 10, 1);
  // A changed email or address matters as much as a new account — it is how a
  // contact record goes stale without anyone noticing.
  add_action('woocommerce_update_customer',      function ($user_id) { roveki_push_event('customer.updated', $user_id); }, 10, 1);
});

/** (2) Incremental REST sync — poll: a 15-minute WP-cron safety net, kept in
 * step with the toggle on every load (self-healing, no activation dance). */
add_filter('cron_schedules', function ($s) {
  $s['roveki_15min'] = array('interval' => 900, 'display' => 'Every 15 minutes (Roveki CRM)');
  return $s;
});
add_action('roveki_sync_cron', 'roveki_ping');
add_action('init', function () {
  $scheduled = (bool) wp_next_scheduled('roveki_sync_cron');
  if (roveki_sync_on() && !$scheduled) {
    wp_schedule_event(time() + 60, 'roveki_15min', 'roveki_sync_cron');
  } elseif (!roveki_sync_on() && $scheduled) {
    wp_clear_scheduled_hook('roveki_sync_cron');
  }
});

/** (2b) Signed check-in — the CRM's store-write channel refuses to command a store
 * that hasn't recently PROVED it is alive and paired. Nothing else re-checks in
 * (the sync ping doesn't, and the settings page is only visited occasionally), so
 * without this cron the write feature would sit permanently "stale". Independent
 * of the sync toggle: it is about liveness, not data. */
add_action('roveki_health_cron', 'roveki_health');
add_action('init', function () {
  if (!wp_next_scheduled('roveki_health_cron')) {
    wp_schedule_event(time() + 120, 'roveki_15min', 'roveki_health_cron');
  }
});
// Pair on activation: the health handshake stores the HMAC push secret so order
// pushes are signed from the first order (before anyone opens the settings page).
register_activation_hook(__FILE__, 'roveki_health');
register_deactivation_hook(__FILE__, function () {
  wp_clear_scheduled_hook('roveki_sync_cron');
  wp_clear_scheduled_hook('roveki_health_cron');
  // The one-shot jobs too. A queued delivery or ping that fires after the plugin
  // is switched off has no handler registered, so WP-Cron retries a dead hook on
  // every request until something clears it.
  wp_clear_scheduled_hook('roveki_ping_job');
  wp_clear_scheduled_hook('roveki_deliver');
  if (function_exists('as_unschedule_all_actions')) {
    as_unschedule_all_actions('roveki_ping_job', array(), 'roveki');
    as_unschedule_all_actions('roveki_deliver', array(), 'roveki');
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
function roveki_uninstall() {
  delete_option('roveki_push_secret');
  delete_option('roveki_dead_events');
  delete_option('roveki_last_ping_error');
  delete_option('roveki_last_delivery_error');
  delete_transient('roveki_ping_lock');
  wp_clear_scheduled_hook('roveki_sync_cron');
  wp_clear_scheduled_hook('roveki_health_cron');
  wp_clear_scheduled_hook('roveki_ping_job');
  wp_clear_scheduled_hook('roveki_deliver');
  if (function_exists('as_unschedule_all_actions')) {
    as_unschedule_all_actions('roveki_ping_job', array(), 'roveki');
    as_unschedule_all_actions('roveki_deliver', array(), 'roveki');
  }
}
register_uninstall_hook(__FILE__, 'roveki_uninstall');

/** Inject the CRM embed scripts before </body>. */
add_action('wp_footer', function () {
  $app = ROVEKI_APP;
  $key = esc_attr(ROVEKI_KEY);
  if (roveki_chat_on()) {
    echo '<script src="' . esc_url($app . '/api/widget/embed') . '" data-key="' . $key . '" async></script>' . "\\n";
  }
  if (roveki_track_on()) {
    // Tell the CRM who's browsing when a shop user is logged in, so presence can
    // be aligned to their CRM contact (the embed reads window.__rovekiUser).
    $cu = wp_get_current_user();
    if ($cu && $cu->exists()) {
      echo '<script>window.__rovekiUser=' . wp_json_encode(array('email' => $cu->user_email, 'name' => $cu->display_name, 'id' => $cu->ID)) . ';</script>' . "\\n";
    }
    // Authoritative WooCommerce context for the tracker — real product id/price/
    // currency, the live cart total, and the completed order — so events don't rely
    // on fragile DOM/URL scraping. All WC-native (HPOS-safe).
    if (function_exists('is_product') && is_product()) {
      $dp = wc_get_product(get_the_ID());
      if ($dp) {
        echo '<script>window.__rovekiProduct=' . wp_json_encode(array('id' => $dp->get_id(), 'name' => $dp->get_name(), 'price' => $dp->get_price(), 'currency' => get_woocommerce_currency())) . ';</script>' . "\\n";
      }
    }
    if (function_exists('WC') && WC() && WC()->cart) {
      echo '<script>window.rovekiCartTotal=' . wp_json_encode((float) WC()->cart->get_total('edit')) . ';</script>' . "\\n";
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
        echo '<script>window.__rovekiOrder=' . wp_json_encode(array('id' => $dorder->get_id(), 'total' => $dorder->get_total(), 'currency' => $dorder->get_currency(), 'email' => $dorder->get_billing_email(), 'items' => $ditems)) . ';</script>' . "\\n";
      }
    }
    // Signed tracking token: an hourly-rotating HMAC over the paired push secret
    // (server-side only — never the secret itself). The embed echoes it on every
    // event. NOTE: this inline copy is frozen by full-page caches (WP Rocket,
    // LiteSpeed, Varnish, Cloudflare APO…) — the embed detects a stale bucket
    // and refreshes via the uncacheable admin-ajax endpoint below, so cached
    // pages and long-lived tabs keep sending valid tokens.
    $tsec = get_option('roveki_push_secret', '');
    if (!empty($tsec)) {
      echo '<script>window.__rovekiTrack=' . wp_json_encode(roveki_track_token_payload($tsec)) . ';</script>' . "\\n";
    }
    echo '<script src="' . esc_url($app . '/api/track/embed') . '" data-key="' . $key . '" async></script>' . "\\n";
  }
  if (roveki_push_on()) {
    echo '<script src="' . esc_url($app . '/api/push/embed') . '" data-sw="/roveki-push-sw.js" async></script>' . "\\n";
  }
});

/**
 * Serve the push service worker from the site root (SW scope requires same
 * origin). It simply imports the CRM's worker, so push logic stays up to date.
 */
add_action('init', function () {
  $path = strtok($_SERVER['REQUEST_URI'], '?');
  if ($path === '/roveki-push-sw.js') {
    if (!roveki_push_on()) { status_header(404); exit; }
    header('Content-Type: application/javascript; charset=utf-8');
    header('Service-Worker-Allowed: /');
    echo "importScripts('" . esc_url_raw(ROVEKI_APP . '/api/push/sw.js') . "');";
    exit;
  }
});
`;
