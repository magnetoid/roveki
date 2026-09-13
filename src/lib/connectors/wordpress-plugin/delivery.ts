/**
 * Getting store events to the CRM: the debounced pull nudge, and the durable
 * per-event delivery queue with its retry ladder and dead-letter park.
 */

export const DELIVERY_PHP = `
/**
 * Ask the CRM to run an incremental pull from the Woo REST API (the CRM reads
 * only — it never writes to this store). Non-blocking so it never slows the
 * shop; a 30s transient coalesces a burst of changes into one ping, and the CRM
 * debounces again on its side.
 */
function roveki_ping() {
  if (get_transient('roveki_ping_lock')) { return; }
  set_transient('roveki_ping_lock', 1, 30);
  // Deferred for the same reason the event push is: this is the 15-minute SAFETY
  // NET, and it used to run on the identical fire-and-forget mechanism as the
  // thing it was meant to back up. Both failing the same way at the same time is
  // what turned a dropped order into ~12h of staleness instead of ~15 minutes.
  if (function_exists('as_schedule_single_action')) {
    as_schedule_single_action(time(), 'roveki_ping_job', array(), 'roveki');
    return;
  }
  wp_schedule_single_event(time(), 'roveki_ping_job', array(), true);
  if (function_exists('spawn_cron')) { spawn_cron(); }
}

add_action('roveki_ping_job', 'roveki_ping_deliver');

/** Deliver the pull nudge. No retry ladder: unlike an event this carries no id
 *  that could be lost, it only asks the CRM to run an incremental pull, and the
 *  cron re-issues it every 15 minutes. Blocking only so a failure is visible. */
function roveki_ping_deliver() {
  $res = wp_remote_post(ROVEKI_APP . '/api/ingest/woo?key=' . rawurlencode(ROVEKI_KEY), array(
    'timeout'             => 8,
    'blocking'            => true,
    'redirection'         => 0,
    'limit_response_size' => 16384,
    'user-agent'          => 'Roveki/' . ROVEKI_VERSION . '; ' . home_url(),
    'headers'             => array('X-Roveki-Key' => ROVEKI_KEY),
    'body'                => array('site' => home_url()),
  ));
  if (is_wp_error($res)) {
    update_option('roveki_last_ping_error', gmdate('c') . ' ' . $res->get_error_message(), false);
    return;
  }
  $code = (int) wp_remote_retrieve_response_code($res);
  if ($code >= 200 && $code < 300) { delete_option('roveki_last_ping_error'); return; }
  update_option('roveki_last_ping_error', gmdate('c') . ' HTTP ' . $code, false);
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
function roveki_push_event($event, $id) {
  $uuid = function_exists('wp_generate_uuid4') ? wp_generate_uuid4() : md5(uniqid('', true));
  roveki_enqueue_delivery($event, (int) $id, $uuid, 0, 0);
}

/** Schedule one delivery attempt. Action Scheduler ships WITH WooCommerce, so it
 *  is the reliable path here; WP-Cron is the fallback, spawned explicitly so a
 *  quiet store with no follow-up traffic still delivers. */
function roveki_enqueue_delivery($event, $id, $uuid, $attempt, $delay) {
  $args = array($event, (int) $id, $uuid, (int) $attempt);
  $when = time() + max(0, (int) $delay);
  if (function_exists('as_schedule_single_action')) {
    as_schedule_single_action($when, 'roveki_deliver', $args, 'roveki');
    return;
  }
  // The trailing true makes a duplicate schedule an error rather than a silent
  // no-op, so a genuine clash surfaces instead of losing the event.
  wp_schedule_single_event($when, 'roveki_deliver', $args, true);
  if ($delay <= 0 && function_exists('spawn_cron')) { spawn_cron(); }
}

/** How many times a single event is attempted before it is parked. */
function roveki_max_attempts() { return 6; }

add_action('roveki_deliver', 'roveki_deliver_event', 10, 4);

/**
 * Deliver one queued event, and decide whether a failure is worth repeating.
 *
 * BLOCKING on purpose: this runs in a background job, not the shopper's request,
 * so there is a real response to classify. The distinction that matters is
 * permanent vs transient — retrying a 400 forever is noise, while giving up on a
 * 503 is the data loss this whole mechanism exists to prevent.
 */
function roveki_deliver_event($event, $id, $uuid, $attempt = 0) {
  $attempt = (int) $attempt;
  $body = wp_json_encode(array('event' => $event, 'id' => (int) $id, 'uuid' => $uuid, 'attempt' => $attempt));
  $headers = array(
    'Content-Type'     => 'application/json',
    'X-Roveki-Key'      => ROVEKI_KEY,
    'X-Roveki-Event-Id' => $uuid,
  );
  $secret = get_option('roveki_push_secret', '');
  if ($secret) {
    $headers['X-Roveki-Signature'] = 'sha256=' . hash_hmac('sha256', $body, $secret);
  }
  $res = wp_remote_post(ROVEKI_APP . '/api/ingest/woo/event?key=' . rawurlencode(ROVEKI_KEY), array(
    'timeout'             => 8,
    'blocking'            => true,
    'redirection'         => 0,
    'limit_response_size' => 65536,
    'user-agent'          => 'Roveki/' . ROVEKI_VERSION . '; ' . home_url(),
    'headers'             => $headers,
    'body'                => $body,
  ));

  if (is_wp_error($res)) {
    roveki_retry_delivery($event, $id, $uuid, $attempt, $res->get_error_message(), 0);
    return;
  }
  $code = (int) wp_remote_retrieve_response_code($res);
  if ($code >= 200 && $code < 300) {
    delete_option('roveki_last_delivery_error');
    return;
  }
  // 4xx is us, not them: a bad signature, a rejected body, an unknown event. The
  // next identical attempt fails identically, so parking it immediately is both
  // cheaper and more honest than six rounds of the same rejection. 408 and 429
  // are the exceptions — they explicitly mean "try again".
  if ($code >= 400 && $code < 500 && $code !== 408 && $code !== 429) {
    roveki_park_delivery($event, $id, $uuid, $attempt, 'HTTP ' . $code . ' (permanent)');
    return;
  }
  $retry_after = 0;
  $ra = wp_remote_retrieve_header($res, 'retry-after');
  if ($ra !== '' && is_numeric($ra)) { $retry_after = (int) $ra; }
  roveki_retry_delivery($event, $id, $uuid, $attempt, 'HTTP ' . $code, $retry_after);
}

/** Re-queue with capped exponential backoff, honouring Retry-After when given. */
function roveki_retry_delivery($event, $id, $uuid, $attempt, $why, $retry_after) {
  $next = $attempt + 1;
  if ($next >= roveki_max_attempts()) {
    roveki_park_delivery($event, $id, $uuid, $attempt, $why);
    return;
  }
  $delay = min(300, 10 * pow(2, $attempt));
  if ($retry_after > 0) { $delay = min(3600, $retry_after); }
  roveki_enqueue_delivery($event, $id, $uuid, $next, $delay);
}

/**
 * Give up on an event, but leave evidence.
 *
 * A silent drop is what made the old behaviour so hard to notice, so the last
 * failure is kept where the settings page can show it. Bounded to the most
 * recent few: this is a health signal, not a log, and it must never grow into
 * something that bloats wp_options.
 */
function roveki_park_delivery($event, $id, $uuid, $attempt, $why) {
  $dead = get_option('roveki_dead_events', array());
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
  update_option('roveki_dead_events', $dead, false);
  update_option('roveki_last_delivery_error', gmdate('c') . ' ' . $event . '#' . (int) $id . ' — ' . $why, false);
}
`;
