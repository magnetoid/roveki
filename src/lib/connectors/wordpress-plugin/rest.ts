/**
 * The plugin's own REST routes and the HMAC signature checks that guard them.
 * Ordering and pricing are separate message spaces: a signature captured for
 * one can never be replayed against the other.
 */

export const REST_PHP = `/**
 * Inbound signed command channel (ADR 0026) — the ONE place the CRM may MUTATE
 * this store. Everything else the CRM does is read-only over the Woo REST API.
 * A command is accepted only when HMAC-signed with the paired secret and runs
 * natively inside WooCommerce here, so the CRM never holds a Woo write credential.
 */
add_action('rest_api_init', function () {
  register_rest_route('roveki/v1', '/order', array(
    'methods'             => 'POST',
    'callback'            => 'roveki_create_order',
    'permission_callback' => 'roveki_verify_signature',
  ));
  register_rest_route('roveki/v1', '/order/price', array(
    'methods'             => 'POST',
    'callback'            => 'roveki_price_order',
    'permission_callback' => 'roveki_verify_price_signature',
  ));
});

/**
 * Fail-closed HMAC verification of an inbound command. Rejects when no secret is
 * paired (the opposite of the outbound push, which may go unsigned before
 * pairing) — a store write must NEVER be accepted unauthenticated. Secret read
 * from a WP option, never baked into the plugin file.
 *
 * Domain-separated: the signed message is the purpose tag 'roveki:create_order:v1:'
 * PLUS the raw body — never the bare body. This is deliberate: the plugin also
 * serves a PUBLIC hourly tracking token (hash_hmac over 'track:'<hour> with the
 * same secret); without a tag, that public token would be a valid signature for
 * a body of 'track:'<hour>, letting an unauthenticated caller satisfy this write
 * gate. The tag makes the two message spaces disjoint.
 */
function roveki_verify_signature($request) {
  return roveki_verify_tagged($request, 'roveki:create_order:v1:');
}

/** Pricing is a different message space from ordering: a signature captured for
 * one must never authorise the other. */
function roveki_verify_price_signature($request) {
  return roveki_verify_tagged($request, 'roveki:price_order:v1:');
}

function roveki_verify_tagged($request, $tag) {
  $secret = get_option('roveki_push_secret', '');
  if (empty($secret)) { return false; }
  $sig = $request->get_header('x_roveki_signature');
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
function roveki_writes_enabled() {
  $res = wp_remote_get(ROVEKI_APP . '/api/connectors/wordpress/write-status?key=' . rawurlencode(ROVEKI_KEY), array('timeout' => 5));
  if (is_wp_error($res) || (int) wp_remote_retrieve_response_code($res) !== 200) { return false; }
  $data = json_decode(wp_remote_retrieve_body($res), true);
  return is_array($data) && !empty($data['write_enabled']);
}
`;
