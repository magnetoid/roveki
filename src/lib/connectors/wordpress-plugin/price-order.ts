/**
 * Pricing a basket the way the store itself would — coupons, tax and shipping
 * — so the CRM never has to reimplement WooCommerce's arithmetic.
 */

export const PRICE_ORDER_PHP = `/**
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
function roveki_price_order($request) {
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
`;
