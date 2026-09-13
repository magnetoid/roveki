/**
 * The on-site tracking token (signed, hourly, never the secret itself) and the
 * signed health check-in the CRM uses to confirm the pairing.
 */
import type { WpPluginConfig } from "./config";

export function trackingPhp(cfg: WpPluginConfig): string {
  return `/** The signed tracking token for the current hour (never the secret itself). */
function roveki_track_token_payload($secret) {
  $tb = (int) floor(time() / 3600);
  return array('tt' => $tb, 'ts' => hash_hmac('sha256', 'track:' . $tb, $secret));
}

/** Uncacheable token refresh for the tracker: full-page caches freeze the inline
 * token in the HTML, so the embed re-fetches here (admin-ajax is excluded from
 * page caching by every major cache plugin) when its copy goes stale. Public by
 * design — it returns only the hourly HMAC, which any live page carries anyway. */
function roveki_track_token_ajax() {
  nocache_headers();
  $tsec = get_option('roveki_push_secret', '');
  if (empty($tsec) || !roveki_track_on()) {
    wp_send_json(array());
  }
  wp_send_json(roveki_track_token_payload($tsec));
}
add_action('wp_ajax_nopriv_roveki_track_token', 'roveki_track_token_ajax');
add_action('wp_ajax_roveki_track_token', 'roveki_track_token_ajax');

/**
 * Health handshake: confirm the CRM is reachable and our key is valid, and
 * register this site (URL, versions, Woo state) so the CRM shows it as connected.
 * Returns the decoded response array, or null if the CRM couldn't be reached.
 */
function roveki_health() {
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
  $headers = array('X-Roveki-Key' => ROVEKI_KEY, 'Content-Type' => 'application/json');
  $hsecret = get_option('roveki_push_secret', '');
  if ($hsecret) {
    $headers['X-Roveki-Signature'] = 'sha256=' . hash_hmac('sha256', 'roveki:health:v1:' . $body, $hsecret);
  }
  $res = wp_remote_post(ROVEKI_APP . '/api/connectors/wordpress/health', array(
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
    update_option('roveki_push_secret', $data['push_secret'], false);
  }
  return is_array($data) ? $data : null;
}
`;
}
