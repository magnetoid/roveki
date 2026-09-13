/**
 * Creating a WooCommerce order from a CRM draft — the ADR-0026 exception,
 * native inside WordPress, off unless an admin has enabled store writes.
 */

export const CREATE_ORDER_PHP = `/**
 * Create (or reuse) a native PENDING order for a CRM draft and return its pay-link.
 * Prices are authoritative from the store catalogue — the CRM sends only product
 * ids + quantities, never a price. HPOS-safe (wc_create_order / wc_get_order).
 */
function roveki_create_order($request) {
  if (!class_exists('WooCommerce') || !function_exists('wc_create_order')) {
    return new WP_Error('woo_inactive', 'WooCommerce is not active', array('status' => 400));
  }
  // Real-time kill-switch: ask the CRM whether store writes are enabled RIGHT NOW.
  // A valid signature is necessary but not sufficient — an admin can disable writes
  // in the CRM and this route stops creating orders on the next attempt, even for a
  // correctly-signed request. Fail-closed: if the CRM can't be reached, refuse.
  if (!roveki_writes_enabled()) {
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
      'roveki_draft_id' => (string) $draft_id,
      'meta_query'     => array(array('key' => '_roveki_draft_id', 'value' => (string) $draft_id)),
    ));
    if (!empty($existing)) {
      $eo = wc_get_order($existing[0]);
      if ($eo && (string) $eo->get_meta('_roveki_draft_id') === (string) $draft_id) {
        // Resume ONLY an order this plugin version created and left unfinished,
        // and only while it is still untouched (pending). Absent meta means "built
        // by an older plugin", NOT "half-built": treating it as resumable would
        // delete the customer's quoted lines and reprice the order at today's
        // catalogue prices — on an order they may already have paid.
        $resumable = $eo->get_meta('_roveki_build_v') !== ''
          && $eo->get_meta('_roveki_build_done') !== 'yes'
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
      $order->update_meta_data('_roveki_draft_id', (string) $draft_id);
      $order->update_meta_data('_roveki_build_v', ROVEKI_VERSION);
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
        $order->add_order_note('Roveki CRM: coupon "' . sanitize_text_field($body['coupon']) . '" was not applied — ' . $applied->get_error_message());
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
  $order->update_meta_data('_roveki_build_done', 'yes');
  $order->save();

  // Now that the order is complete, move it to the requested status so stock
  // reduction and the customer notification fire against real lines and a real
  // recipient.
  if ($status !== 'pending') {
    $order->update_status($status, 'Created from a Roveki CRM quote.');
  }

  return array(
    'order_id'     => $order->get_id(),
    'order_number' => $order->get_order_number(),
    'pay_url'      => $order->get_checkout_payment_url(),
    'reused'       => false,
  );
}

/** Let wc_get_orders(array('roveki_draft_id' => N)) filter by our order meta on
 * the classic (CPT) order store. HPOS honors the meta_query arg we also pass,
 * so the idempotency lookup works under both storages. */
add_filter('woocommerce_order_data_store_cpt_get_orders_query', function ($query, $query_vars) {
  if (!empty($query_vars['roveki_draft_id'])) {
    $query['meta_query'][] = array('key' => '_roveki_draft_id', 'value' => (string) $query_vars['roveki_draft_id']);
  }
  return $query;
}, 10, 2);
`;
