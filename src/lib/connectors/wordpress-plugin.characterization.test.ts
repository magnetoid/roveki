// → src/lib/connectors/wordpress-plugin.characterization.test.ts (WordPress push connector)
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  renderPluginPhp,
  buildWordpressPlugin,
  WORDPRESS_PLUGIN_VERSION,
  type WpPluginConfig,
} from "@/lib/connectors/wordpress-plugin";
import { STORE_EVENT_LABELS } from "@/lib/woo/store-event-labels";

/**
 * The generated plugin is PHP-as-a-string, so there's no live WordPress to run in
 * CI — pin its load-bearing wiring here: signed order push to the event endpoint,
 * the secret sourced from a WP option (never baked), HPOS compatibility, the pull
 * safety nets retained, and the ONE audited store-write path (ADR 0026): a signed,
 * fail-closed create-order REST route that runs natively inside WooCommerce.
 *
 * ADR-0007/0026 boundary still pinned below: the plugin never calls the Woo REST
 * API and issues no REST write-method literals — a store mutation happens only via
 * native WC calls (`wc_create_order`) behind an HMAC-verified permission callback.
 */

const CFG: WpPluginConfig = {
  appUrl: "https://crm.example.com",
  siteKey: "sk_test",
  chat: true,
  tracking: true,
  push: true,
  webhooks: true,
  sync: true,
  storeHost: "shop.example.com",
  version: WORDPRESS_PLUGIN_VERSION,
};

const php = renderPluginPhp(CFG);

test("every order hook pushes a signed event to /api/ingest/woo/event", () => {
  // This used to assert all three hooks shared ONE closure pushing the single
  // name 'order.updated'. They no longer do, on purpose: the name now says what
  // happened, so status_changed takes the transition and new_order announces a
  // first order. What must hold is that each hook still reaches the push helper.
  for (const hook of ["woocommerce_new_order", "woocommerce_order_status_changed", "woocommerce_update_order"]) {
    assert.match(php, new RegExp(`add_action\\('${hook}',`), `${hook} is still hooked`);
  }
  assert.match(php, /add_action\('woocommerce_update_order',\s*\$push_order/, "a plain edit is still a generic update");
  assert.match(
    php,
    /\$push_order = function \(\$order_id\) \{ roveki_push_event\('order\.updated', \$order_id\); \}/,
    "the generic push closure carries the order id",
  );
  assert.match(php, /function roveki_push_event\(\$event, \$id\)/, "push helper defined");
  assert.match(php, /\/api\/ingest\/woo\/event\?key=/, "posts to the signed event endpoint");
});

test("push events are HMAC-signed with the paired secret from a WP option (never baked)", () => {
  assert.match(php, /hash_hmac\('sha256', \$body, \$secret\)/, "HMAC over the request body");
  assert.match(php, /X-Roveki-Signature/, "signature header sent");
  assert.match(php, /get_option\('roveki_push_secret'/, "secret read from a WP option (survives updates)");
  assert.doesNotMatch(php, /define\(\s*'ROVEKI_(PUSH_)?SECRET'/, "the signing secret is NEVER baked into the plugin file");
});

test("the health handshake stores the push secret and pairs on activation", () => {
  // The explicit `false` is the autoload flag and is asserted on its own below;
  // matched loosely here so this test keeps testing the handshake, not the flag.
  assert.match(php, /update_option\('roveki_push_secret', \$data\['push_secret'\]/, "stores the handed-back secret");
  assert.match(php, /register_activation_hook\(__FILE__, 'roveki_health'\)/, "pairs at install");
});

test("the check-in is SIGNED once paired, and re-runs on a cron", () => {
  // The CRM authenticates the health route with the PUBLISHABLE site key, so an
  // unsigned check-in proves nothing about who sent it. Only a signed one may arm
  // (or disarm) the store-write channel — domain-tagged so it can't be replayed
  // as a create-order signature or produced from the public track token.
  assert.match(
    php,
    /hash_hmac\('sha256', 'roveki:health:v1:' \. \$body, \$hsecret\)/,
    "check-in body is signed, domain-tagged",
  );
  // Nothing else re-checks in (the sync ping doesn't, and the settings page is
  // only visited occasionally), so without this the write channel would sit
  // permanently "stale" and the feature would be unusable.
  assert.match(php, /add_action\('roveki_health_cron', 'roveki_health'\)/, "health runs on a cron");
  assert.match(php, /wp_schedule_event\(time\(\) \+ 120, 'roveki_15min', 'roveki_health_cron'\)/, "every 15 minutes");
  assert.match(php, /wp_clear_scheduled_hook\('roveki_health_cron'\)/, "and is cleared on deactivation");
});

test("injects authoritative Woo context for the tracker (product, cart, order)", () => {
  assert.match(php, /window\.__rovekiProduct=/, "product global emitted");
  assert.match(php, /wc_get_product\(get_the_ID\(\)\)/, "real product via WooCommerce (not DOM scraping)");
  assert.match(php, /window\.rovekiCartTotal=/, "cart total global emitted");
  assert.match(php, /WC\(\)->cart->get_total\('edit'\)/, "real live cart total");
  assert.match(php, /window\.__rovekiOrder=/, "order global emitted");
  assert.match(php, /is_order_received_page\(\)/, "order global gated to the thank-you page");
  assert.match(php, /wc_get_order\(/, "real order via WooCommerce (HPOS-safe)");
});

test("the order global is AUTHORISED by the order key, not just by the page", () => {
  // This assertion used to be `is_order_received_page()` alone, and that pinned
  // the wrong guarantee: it is a page predicate (checkout page id + query var)
  // and never looks at the key. WooCommerce renders "Invalid order." at HTTP 200
  // when the key is missing or wrong, so wp_footer still fires — which meant
  // requesting /checkout/order-received/<n>/ with no key returned that order's
  // billing email, total and line items to an anonymous visitor, enumerable by
  // id. Pin the actual access check.
  assert.match(
    php,
    /hash_equals\(\$dorder->get_order_key\(\), \$dkey\)/,
    "the thank-you order global must be authorised with hash_equals against the order key",
  );
  // Timing-safe, and unslashed before sanitising (WordPress adds slashes to $_GET).
  assert.match(php, /\$dkey = isset\(\$_GET\['key'\]\) \? sanitize_text_field\(wp_unslash\(\$_GET\['key'\]\)\)/);
  // `={2}` rather than a literal pair of equals signs: the lint rule that bans
  // loose equality reads this file as TypeScript and would flag the regex itself.
  assert.doesNotMatch(php, /\$dkey\s*={2}\s*\$dorder/, "the key must not be compared with loose equality");
});

test("declares HPOS (custom order tables) compatibility", () => {
  assert.match(php, /before_woocommerce_init/);
  assert.match(php, /FeaturesUtil::declare_compatibility\('custom_order_tables', __FILE__, true\)/);
});

test("new customer registrations push a customer.created event", () => {
  assert.match(
    php,
    /\$push_customer = function \(\$user_id\) \{ roveki_push_event\('customer\.created', \$user_id\); \}/,
    "registration push closure carries the user id",
  );
  for (const hook of ["woocommerce_created_customer", "user_register"]) {
    assert.match(php, new RegExp(`add_action\\('${hook}',\\s*\\$push_customer`), `${hook} routes to the push closure`);
  }
});

test("keeps the pull safety nets (15-min cron + ping-to-pull endpoint)", () => {
  assert.match(php, /roveki_sync_cron/, "WP-cron safety net retained");
  assert.match(php, /\/api\/ingest\/woo\?key=/, "the incremental ping-to-pull path is retained");
  assert.match(php, /function roveki_ping\(\)/, "ping helper retained (products + cron)");
});

test("ADR-0007/0026 boundary: the plugin never calls the Woo REST API or issues REST writes", () => {
  // Store mutation (create-order) happens via NATIVE WC calls behind a signed
  // route — never by the plugin calling the Woo REST API, and never with a REST
  // write-method literal. Pin the boundary broadly (any wc namespace/version, not
  // just wc/v3; the WP POST idiom, not just a 'method' literal), so a future
  // direct-Woo-REST-write regression can't ship green. Also machine-guarded by an
  // ADR-0026 torsor forbid_pattern on this file.
  assert.doesNotMatch(php, /wp-json\/wc[/-]/, "no direct Woo REST call to ANY wc namespace/version");
  assert.doesNotMatch(php, /'method'\s*=>\s*'(POST|PUT|DELETE|PATCH)'/, "no REST write HTTP method literals");
  // The plugin's only outbound POSTs are to the CRM (roveki.* endpoints), never
  // to a Woo REST path — assert no wp_remote_post/request targets a wc REST route.
  assert.doesNotMatch(php, /wp_remote_(post|request)\([^;]*wp-json\/wc/, "no wp_remote_* to the Woo REST API");
});

test("ADR-0026: registers a signed, fail-closed create-order route (native WC, pay-link)", () => {
  // The one audited store-write path: a POST route whose permission callback is
  // the HMAC verifier, executing a native pending order.
  assert.match(
    php,
    /register_rest_route\('roveki\/v1',\s*'\/order',\s*array\(\s*'methods'\s*=>\s*'POST'/,
    "POST /roveki/v1/order route registered",
  );
  assert.match(php, /'permission_callback'\s*=>\s*'roveki_verify_signature'/, "route gated by the HMAC verifier");
  assert.match(php, /function roveki_create_order\(\$request\)/, "create-order handler defined");
  // Operator-chosen status, validated against an allow-list, default 'pending'.
  assert.match(php, /\$allowed_status = array\('pending', 'on-hold', 'processing', 'completed'\)/, "status allow-list");
  assert.match(php, /in_array\(\$body\['status'\], \$allowed_status, true\)\s*\)\s*\?\s*\$body\['status'\]\s*:\s*'pending'/, "invalid status falls back to pending");
  // Build THEN transition. Creating straight into a final status fires the
  // status-transition hooks on an empty order: core marks it stock-reduced without
  // decrementing anything (so the lines added afterwards never touch inventory)
  // and generates the customer email before there is a recipient for it.
  assert.match(php, /wc_create_order\(array\('status'\s*=>\s*'pending'\)\)/, "always creates as pending");
  assert.doesNotMatch(php, /wc_create_order\(array\('status'\s*=>\s*\$status\)\)/, "never creates directly in the final status");
  assert.match(
    php,
    /if \(\$status !== 'pending'\) \{\s*\$order->update_status\(\$status/,
    "transitions to the chosen status only after the order is built",
  );
  // Every requested line must resolve, or the whole command fails: a silently
  // dropped (deleted/trashed) product would produce a pay-link that undercharges
  // against the quote the customer was given.
  assert.match(php, /WP_Error\('unknown_product'/, "refuses when a requested product no longer resolves");
  assert.match(php, /WP_Error\('no_items'/, "refuses a command with no purchasable lines");
  assert.match(php, /get_checkout_payment_url\(\)/, "returns a customer pay-link");
  assert.match(php, /update_meta_data\('_roveki_draft_id'/, "stamps the draft id for idempotent reuse");
  // The draft-id stamp is persisted BEFORE the lines are built, so an interruption
  // partway through leaves an order this draft can find and resume rather than an
  // orphan plus a duplicate on retry. `_roveki_build_done` marks a finished build.
  assert.match(php, /_roveki_build_done/, "marks a completed build");
  // Resume is opt-IN via a positive marker this version writes, and only while the
  // order is untouched. Inferring "half-built" from ABSENT meta would delete the
  // quoted lines of an order an older plugin built (and may already be paid).
  assert.match(php, /_roveki_build_v/, "stamps a positive build marker at create time");
  assert.match(
    php,
    /\$resumable = \$eo->get_meta\('_roveki_build_v'\) !== ''\s*&&\s*\$eo->get_meta\('_roveki_build_done'\) !== 'yes'\s*&&\s*\$eo->get_status\(\) === 'pending'/,
    "resume requires our marker, an unfinished build, AND a still-pending order",
  );
  assert.match(php, /if \(!\$resumable\) \{\s*return array\('order_id'/, "anything else is returned as-is, never rebuilt");
  // The idempotency lookup must precede line resolution: returning a 4xx while an
  // order for this draft exists tells the CRM "nothing was created", releasing the
  // draft and orphaning a real payable order.
  assert.ok(
    php.indexOf("roveki_draft_id' => (string) $draft_id") < php.indexOf("WP_Error('unknown_product'"),
    "idempotent reuse is checked BEFORE any line can fail",
  );
  assert.match(php, /WP_Error\('unknown_product_partial'[\s\S]{0,200}'status' => 503/, "a partial order makes the failure ambiguous (5xx), not a rejection");
  // Idempotent reuse must filter by the draft-id meta the SUPPORTED way (custom
  // arg via our get_orders_query filter for CPT + meta_query for HPOS) — NOT the
  // top-level meta_key/meta_value that wc_get_orders silently ignores (which would
  // match the newest UNRELATED order and leak a stranger's pay-link).
  assert.match(php, /woocommerce_order_data_store_cpt_get_orders_query/, "registers the meta query filter (CPT)");
  assert.match(php, /'roveki_draft_id'\s*=>\s*\(string\)\s*\$draft_id/, "queries by the custom draft-id arg");
  assert.match(php, /'meta_query'\s*=>\s*array\(array\('key'\s*=>\s*'_roveki_draft_id'/, "and by meta_query (HPOS)");
  assert.doesNotMatch(php, /wc_get_orders\([^)]*'meta_key'\s*=>/, "never the unsupported top-level meta_key (silent-match leak)");
  // Post-verify: only reuse an order whose meta ACTUALLY equals the draft id, so a
  // backend that ignored the filter can never hand back an unrelated order.
  assert.match(php, /\$eo->get_meta\('_roveki_draft_id'\)\s*===\s*\(string\)\s*\$draft_id/, "post-verifies the meta before reuse");
});

test("ADR-0026: the create-order route verifies HMAC fail-closed (rejects when unpaired)", () => {
  assert.match(php, /function roveki_verify_signature\(\$request\)/, "verifier defined");
  // No secret paired → return false (reject). This is the INVERSE of the outbound
  // push, which may go unsigned before pairing; an inbound write must never be
  // accepted unauthenticated.
  assert.match(
    php,
    /\$secret\s*=\s*get_option\('roveki_push_secret',\s*''\);\s*if\s*\(empty\(\$secret\)\)\s*\{\s*return false;/,
    "unpaired → reject (fail-closed)",
  );
  // Domain-separated: HMAC over the purpose tag + body, NOT the bare body — so the
  // plugin's own PUBLIC hourly track-token (HMAC of 'track:'<hour> with the same
  // secret) can never be replayed as a valid write signature. The tag is passed
  // in by each route's verifier (create vs price), so pin the shape, not one
  // caller's literal.
  assert.match(
    php,
    /hash_hmac\('sha256', \$tag \. \$request->get_body\(\), \$secret\)/,
    "HMAC over the domain-tagged message",
  );
  assert.match(
    php,
    /function roveki_verify_signature\(\$request\) \{\s*return roveki_verify_tagged\(\$request, 'roveki:create_order:v1:'\);/,
    "the create-order route's tag is still its own",
  );
  assert.doesNotMatch(php, /hash_hmac\('sha256', \$request->get_body\(\), \$secret\)/, "never signs the bare body (oracle-forgeable)");
  assert.match(php, /hash_equals\(/, "constant-time signature comparison");
  assert.doesNotMatch(php, /define\(\s*'ROVEKI_(PUSH_)?SECRET'/, "verifier secret is NEVER baked into the plugin");
});

test("ADR-0026: create-order rejects a stale/replayed command (send-timestamp guard)", () => {
  // The signed body carries a send time; the handler rejects anything missing it
  // or older than 5 minutes — a captured signed request can't be replayed later.
  assert.match(php, /\$ts = isset\(\$body\['_ts'\]\) \? \(int\) \$body\['_ts'\] : 0;/, "reads the signed send timestamp");
  assert.match(php, /if \(\$ts <= 0 \|\| abs\(time\(\) - \$ts\) > 300\)/, "rejects missing or >5-min-old commands");
});

test("ADR-0026: create-order consults the CRM's real-time write kill-switch (fail-closed)", () => {
  // A valid signature is necessary but not sufficient: the plugin asks the CRM
  // whether writes are enabled RIGHT NOW and refuses otherwise, so the app toggle
  // is a live kill-switch even against a correctly-signed direct request.
  assert.match(php, /function roveki_writes_enabled\(\)/, "kill-switch helper defined");
  assert.match(php, /wp_remote_get\(ROVEKI_APP \. '\/api\/connectors\/wordpress\/write-status\?key='/, "queries the CRM write-status endpoint");
  // Fail-closed: a non-200 / error response → false (refuse).
  assert.match(php, /if \(is_wp_error\(\$res\) \|\| \(int\) wp_remote_retrieve_response_code\(\$res\) !== 200\) \{ return false; \}/, "fail-closed on unreachable/non-200");
  assert.match(php, /!empty\(\$data\['write_enabled'\]\)/, "requires an explicit write_enabled:true");
  // The handler refuses BEFORE creating anything when writes are disabled.
  assert.match(php, /if \(!roveki_writes_enabled\(\)\) \{\s*return new WP_Error\('write_disabled'/, "refuses create when disabled");
});

test("ADR-0026: the delivery line the CRM sends is applied verbatim, and never doubled", () => {
  // The plugin still must not RATE shipping (no cart in a REST request), but it
  // must apply the line the operator picked from the store's own rates —
  // otherwise the customer's pay-link silently covers the goods only.
  assert.match(php, /new WC_Order_Item_Shipping\(\)/, "adds a real shipping line item");
  assert.match(php, /\$ship->set_method_title\(\$sl_label\)/, "labelled as the customer will see it");
  assert.match(php, /\$ship->set_total\(\$sl_cost\)/, "at the cost the CRM sent");
  // Cleared unconditionally before adding: get_items() defaults to line items, so
  // the resume path leaves shipping in place — a retry would otherwise stack a
  // second charge, or keep one the operator has since removed from the quote.
  assert.match(
    php,
    /foreach \(\$order->get_items\('shipping'\) as \$ship_item_id => \$ship_item\) \{ \$order->remove_item\(\$ship_item_id\); \}\s*\n\s*if \(!empty\(\$body\['shipping_line'\]\)/,
    "existing delivery lines are cleared BEFORE the new one is considered",
  );
  assert.match(php, /\$sl_label !== '' && \$sl_cost >= 0/, "half a line (no label, or no cost) is never applied");
});

test("ADR-0026: the CREATE handler applies shipping but never rates it", () => {
  // The distinction is the whole design. The create path has no cart at all, so
  // calling a shipping method there can fatal (null WC()->cart) or mis-rate an
  // address-less package against the Rest-of-World zone. APPLYING a line the
  // operator already chose is just an item write, and is what stops the
  // customer's pay-link covering the goods alone.
  //
  // Scoped to the create handler on purpose: the PRICING handler DOES rate, and
  // legitimately — it runs a real cart via wc_load_cart(). See the test below.
  const create = php.slice(php.indexOf("function roveki_create_order"), php.indexOf("function roveki_price_order"));
  assert.ok(create.length > 500, "found the create handler");
  assert.doesNotMatch(create, /WC_Shipping_Zones::get_zone_matching_package/, "no app-side shipping-zone rating");
  assert.doesNotMatch(create, /->calculate_shipping\(/, "never asks a shipping method to price a package");
  assert.match(php, /\$order->calculate_totals\(\);/, "tallies existing lines (and tax) via WC");
});

test("the pricing route prices an order and creates NOTHING", () => {
  // The whole justification for this route existing outside ADR 0026's write
  // path is that it mutates nothing. If it ever creates an order to read a
  // total off it, that justification is void — and it would burn a real order
  // id (and leave one behind on a crash) every time an operator checked a price.
  const handler = php.slice(php.indexOf("function roveki_price_order"), php.indexOf("function roveki_update_info"));
  assert.ok(handler.length > 500, "found the pricing handler");
  assert.doesNotMatch(handler, /wc_create_order|->save\(\)|update_meta_data|update_status/, "creates and persists nothing");
  // COUNTED, not alternated. This was
  //   /\$cart->empty_cart\(false\);[\s\S]*\$cart->empty_cart\(false\)|empty_cart/
  // and `|` binds at the top level, so the whole thing reduced to "the string
  // empty_cart appears somewhere" — one mention satisfied it. The intended
  // two-site branch could never have matched anyway: the pre-use clear is
  // `$cart->empty_cart(false)` but the cleanup on exit is
  // `WC()->cart->empty_cart(false)`, with no `$cart` in it. So the assertion has
  // only ever tested the weakest of its two halves, on a handler whose entire
  // justification for existing is that it leaves no state behind.
  //
  // Counting the calls sidesteps the spelling difference and says the real
  // thing: cleared before use, and cleared again on the way out.
  assert.ok(
    (handler.match(/->empty_cart\(false\)/g) ?? []).length >= 2,
    "the pricing handler must empty the cart before use AND on every exit path",
  );
  assert.match(handler, /WC_Tax::calc_shipping_tax/, "taxes the operator's chosen delivery on its own");
  assert.match(handler, /remove_filter\('woocommerce_cart_needs_shipping'/, "the filter is removed again");
});

test("delivery rating is OPT-IN, isolated, and off unless asked for", () => {
  // Rating runs third-party shipping methods — the most front-end-assuming code
  // in a typical store. So: it happens only when the CRM asks (rate_shipping),
  // the disabling filter is still applied on every other request, and a method
  // that throws degrades to "no options" instead of failing the price response
  // the operator is waiting on.
  const handler = php.slice(php.indexOf("function roveki_price_order"), php.indexOf("function roveki_update_info"));
  assert.match(handler, /\$want_rates = !empty\(\$body\['rate_shipping'\]\)/, "rating is request-scoped");
  assert.match(
    handler,
    /if \(!\$want_rates\) \{ add_filter\('woocommerce_cart_needs_shipping', '__return_false', 99\); \}/,
    "shipping stays filtered OFF unless rating was asked for",
  );
  assert.match(handler, /if \(\$want_rates\) \{\s*try \{[\s\S]*?\$cart->calculate_shipping\(\)/, "rating is inside its own try");
  assert.match(handler, /catch \(Throwable \$e\) \{\s*\$shipping_options = array\(\);/, "a throwing method yields no options, not a failure");
  // The rate's OWN tax: a delivery method may be zero-rated or use a different
  // tax class from the goods, so it is not re-derivable from the cost.
  assert.match(handler, /\$rate->get_taxes\(\)/, "each option carries the rate's own tax");
  // shipping_rated distinguishes "the store ships nowhere near here" (a real
  // answer the operator must act on) from "we did not ask" / "rating failed".
  assert.match(handler, /'shipping_rated'\s*=>\s*\$shipping_rated/, "reports whether rating actually ran");
});

test("the pricing route answers only for published products, and leaks nothing about them", () => {
  const handler = php.slice(php.indexOf("function roveki_price_order"), php.indexOf("function roveki_update_info"));
  // Answering for drafts/private products turns an authenticated price check
  // into a way to probe what the store has not published yet, and what it costs.
  assert.match(handler, /\$prod->get_status\(\) !== 'publish'/, "published products only");
  assert.doesNotMatch(handler, /\$prod->get_name\(\)/, "no product name echoed back to the caller");
  // A raw Throwable message carries filesystem paths and installed-plugin class
  // names, and this response is rendered straight into the CRM UI.
  assert.doesNotMatch(handler, /\$fail = \$e->getMessage\(\);/, "raw exception text never returned");
  assert.match(handler, /\$fail = \(\$e->getMessage\(\) === 'not_purchasable'\)/, "failures collapse to known codes");
});

test("pricing runs AS the customer, and reports a quantity the store would not honour", () => {
  const handler = php.slice(php.indexOf("function roveki_price_order"), php.indexOf("function roveki_update_info"));
  // Coupons carry per-customer restrictions and usage limits; role/customer
  // pricing plugins filter get_price() by current user. Priced anonymously the
  // store can give the opposite verdict to the one the real order will get.
  assert.match(handler, /WC\(\)->customer->set_billing_email\(\$cust_email\)/, "prices against the real customer");
  assert.match(handler, /WC\(\)->customer->set_id\(\$cust_user->ID\)/, "and as their account where one exists");
  // "Sold individually" and stock caps silently clamp quantity — the order the
  // store builds would then differ from the one just priced.
  assert.match(handler, /\$quantity_adjusted = /, "detects a clamped quantity");
  assert.match(handler, /'quantity_adjusted'\s*=>/, "and reports it");
});

test("pricing and ordering are separate signature domains", () => {
  // A signature captured for one must never authorise the other — the pricing
  // route is reachable with a looser rate limit and no write kill-switch.
  assert.match(php, /roveki:create_order:v1:/, "create keeps its tag");
  assert.match(php, /roveki:price_order:v1:/, "pricing has its own");
  assert.match(
    php,
    /register_rest_route\('roveki\/v1', '\/order\/price'[\s\S]*?'permission_callback' => 'roveki_verify_price_signature'/,
    "the price route verifies with the price-tagged verifier",
  );
});

test("buildWordpressPlugin emits a zip carrying the bumped version", () => {
  // Pin the invariant, not the number: the generated PHP header must carry
  // whatever WORDPRESS_PLUGIN_VERSION currently is. (A hardcoded literal here
  // went stale and silently failed when v0.5.172 bumped the plugin to 1.7.1.)
  assert.match(WORDPRESS_PLUGIN_VERSION, /^\d+\.\d+\.\d+$/, "plugin version is semver");
  assert.ok(php.includes(`Version: ${WORDPRESS_PLUGIN_VERSION}`), "plugin header carries the current version");
  const { filename, body } = buildWordpressPlugin(CFG);
  assert.equal(filename, "roveki-connector.zip");
  assert.ok(body.length > 0, "a non-empty zip is produced");
});

/* ------------------------- durable event delivery -------------------------- */

test("events are QUEUED, not posted inline from the shopper's request", () => {
  // The delivery mechanism used to be `wp_remote_post(..., 'blocking' => false,
  // 'timeout' => 0.5)`. A non-blocking request returns a synthetic response, so
  // there was no status to inspect, nothing inspected it, and nothing was
  // persisted — one cold start dropped the order with no trace on either side,
  // and the CRM cannot ask for a redelivery it never heard about.
  assert.match(php, /function roveki_push_event\(/);
  assert.match(php, /roveki_enqueue_delivery\(/, "the hook must enqueue rather than deliver");
  assert.match(php, /as_schedule_single_action\(/, "Action Scheduler (ships with WooCommerce) is the reliable path");
  assert.match(php, /wp_schedule_single_event\(/, "WP-Cron is the fallback when Action Scheduler is absent");
  assert.match(php, /spawn_cron\(\)/, "a quiet store with no follow-up traffic must still deliver");
});

test("the delivery job blocks, so there is a response to classify", () => {
  assert.match(php, /'blocking'\s*=>\s*true/, "delivery must block — it runs in a job, not the shopper's request");
  assert.doesNotMatch(php, /'timeout'\s*=>\s*0\.5/, "the 0.5s fire-and-forget budget must be gone");
  assert.match(php, /is_wp_error\(\$res\)/, "transport errors must be detected");
  assert.match(php, /wp_remote_retrieve_response_code\(\$res\)/, "the status code must be inspected");
});

test("a permanent failure is not retried, a transient one is", () => {
  // Retrying a 400 six times is noise; giving up on a 503 is the data loss this
  // exists to prevent. 408/429 are 4xx that explicitly mean "try again".
  assert.match(php, /\$code\s*>=\s*400\s*&&\s*\$code\s*<\s*500/, "4xx must be classified separately");
  assert.match(php, /\$code\s*!==\s*408\s*&&\s*\$code\s*!==\s*429/, "408 and 429 must stay retryable");
  assert.match(php, /roveki_park_delivery\(/, "a permanent failure must be parked");
  assert.match(php, /roveki_retry_delivery\(/, "a transient failure must be retried");
  assert.match(php, /retry-after/i, "Retry-After must be honoured when the CRM sends it");
});

test("retries are bounded and backed off, and giving up leaves evidence", () => {
  assert.match(php, /function roveki_max_attempts\(\)\s*\{\s*return \d+;/, "attempts must be capped");
  assert.match(php, /min\(300,\s*10 \* pow\(2, \$attempt\)\)/, "capped exponential backoff");
  // A silent drop is what made the old behaviour so hard to notice.
  assert.match(php, /roveki_dead_events/, "parked events must be recorded for the admin");
  assert.match(php, /array_slice\(\$dead, 0, 20\)/, "the dead-letter record must be bounded, not unbounded growth");
});

test("each delivery carries a stable id so a retry can be recognised", () => {
  assert.match(php, /wp_generate_uuid4\(\)/);
  assert.match(php, /'uuid'\s*=>\s*\$uuid/, "the id must be in the signed body");
  assert.match(php, /'X-Roveki-Event-Id'/, "and echoed as a header");
});

test("delivery still sends only the trigger — the CRM pulls the truth", () => {
  // The charter contract. The body must carry an id to fetch, never order data
  // to trust.
  const deliver = php.slice(php.indexOf("function roveki_deliver_event"), php.indexOf("function roveki_retry_delivery"));
  assert.ok(deliver.length > 200, "delivery function not found");
  assert.doesNotMatch(deliver, /get_billing_email|get_total\(\)|get_items\(\)/, "delivery must not carry order data");
});

/* ---------------------------- event catalogue ------------------------------ */

test("order events are named by WHAT HAPPENED, not just 'something changed'", () => {
  // Every order hook used to push the one name 'order.updated'. The CRM re-pulled
  // correctly, but the name threw away the only thing an automation can act on —
  // whether this was a first order, a payment, a cancellation or a refund.
  assert.match(php, /'processing'\s*=>\s*'order\.paid'/);
  assert.match(php, /'completed'\s*=>\s*'order\.completed'/);
  assert.match(php, /'cancelled'\s*=>\s*'order\.cancelled'/);
  assert.match(php, /'refunded'\s*=>\s*'order\.refunded'/);
  assert.match(php, /roveki_push_event\('order\.created', \$order_id\)/, "a first order is distinguishable");
  // [\s\S] rather than the dotAll flag — the tsconfig target predates it.
  assert.match(php, /add_action\('woocommerce_order_status_changed',[\s\S]*?10, 3\)/, "the transition's from/to must be received");
});

test("a partial refund is pushed even though it changes no status", () => {
  // woocommerce_order_refunded fires for a partial refund, which leaves the order
  // status untouched — so without this hook the money leaving was invisible until
  // the next full pull.
  assert.match(php, /add_action\('woocommerce_order_refunded'/);
});

test("an order LEAVING the store is pushed", () => {
  // Nothing pushed this before: a trashed order kept counting toward CRM revenue
  // until a reconcile happened to notice, up to a day for a recent order.
  assert.match(php, /add_action\('woocommerce_trash_order'/);
  assert.match(php, /add_action\('woocommerce_delete_order'/);
  assert.match(php, /roveki_push_event\('order\.deleted'/);
  // And coming back: an untrashed order must be re-pulled, not left marked gone.
  assert.match(php, /add_action\('untrashed_post'/);
});

test("a customer edit is pushed, not only a registration", () => {
  assert.match(php, /add_action\('woocommerce_update_customer'/);
  assert.match(php, /roveki_push_event\('customer\.updated'/);
});

test("every pushed event name is one the CRM routes", () => {
  // The CRM routes `order.*` by prefix and names customer events exactly, so a
  // typo'd or unprefixed name would be silently answered `{ignored}` and the data
  // would just never arrive.
  const names = [...php.matchAll(/roveki_push_event\('([a-z_.]+)'/g)].map((m) => m[1]);
  assert.ok(names.length >= 8, `expected the widened catalogue, found ${names.length}`);
  for (const n of names) {
    assert.ok(
      n.startsWith("order.") || n === "customer.created" || n === "customer.updated",
      `${n} is not a name the CRM handles — it would be ignored`,
    );
  }
  // The mapped status names too, not just the literal push calls.
  for (const mapped of [...php.matchAll(/=>\s*'(order\.[a-z_]+)'/g)].map((m) => m[1])) {
    assert.ok(mapped.startsWith("order."), `${mapped} must keep the order. prefix the CRM routes on`);
  }
});

test("every event the plugin can send has a plain-English label", () => {
  // The contact timeline renders these. An event with no label falls through to
  // the raw name, so a customer-facing card would read "order.on_hold". Derived
  // from the PHP rather than hand-listed, so adding a hook to the plugin without
  // a label fails here instead of in front of a user.
  const fromPush = [...php.matchAll(/roveki_push_event\('([a-z_.]+)'/g)].map((m) => m[1]);
  const fromMap = [...php.matchAll(/=>\s*'(order\.[a-z_]+)'/g)].map((m) => m[1]);
  const missing = [...new Set([...fromPush, ...fromMap])].filter((e) => !STORE_EVENT_LABELS[e]);
  assert.deepEqual(missing, [], `add these to STORE_EVENT_LABELS:\n  ${missing.join("\n  ")}`);
});

/* ------------------------- money correctness (create) ---------------------- */

test("the resume path clears the coupon, not just the line items", () => {
  // get_items() defaults to 'line_item', so a resumed order kept its coupon
  // item. WooCommerce then REFUSES to re-apply the same code and reports that as
  // a WP_Error RETURN, not a throw — so the try/catch never saw it.
  // calculate_totals() derives discount_total from subtotal minus total, and
  // add_product() sets those equal, so the discount collapsed to zero while the
  // order still RENDERED the coupon line: the customer saw "SAVE20 -£100" on an
  // order whose pay-link charged full price.
  assert.match(
    php,
    /foreach \(\$order->get_items\('coupon'\) as \$c_item\) \{ \$order->remove_coupon\(\$c_item->get_code\(\)\); \}/,
    "coupons must be cleared before the rebuild re-applies them",
  );
  // remove_coupon(code) rather than remove_item(id): applying a coupon to an
  // order increments its usage count, so dropping the item without decrementing
  // burns a use on every retry and can exhaust a single-use code.
  assert.doesNotMatch(php, /get_items\('coupon'\)[\s\S]{0,80}remove_item\(/, "must decrement usage, not just drop the item");
});

test("a rejected coupon is recorded on the order rather than discarded", () => {
  // apply_coupon returns WP_Error; the previous code threw the result away, so an
  // order could quietly charge full price with no trace of why.
  assert.match(php, /\$applied = \$order->apply_coupon\(/);
  assert.match(php, /is_wp_error\(\$applied\)/);
  assert.match(php, /add_order_note\(/, "the operator quoted a discount — the order must say why it vanished");
});

test("create-order only accepts products the store would actually sell", () => {
  // The gate was `status === 'trash'` alone, which accepted draft, pending,
  // private and scheduled products, anything out of stock with backorders off,
  // and products with NO PRICE. A retired product is usually hidden by setting it
  // to Draft and clearing the price (trashing breaks past orders) — so this
  // produced a £0.00 order with a working pay-link.
  assert.match(php, /\$sellable = \$prod/);
  for (const check of [
    /\$prod->get_status\(\) === 'publish'/,
    /\$prod->is_purchasable\(\)/,
    /\$prod->is_in_stock\(\)/,
    /\$prod->has_enough_stock\(\$qty\)/,
  ]) {
    assert.match(php, check, `create-order must check ${String(check)}`);
  }
  assert.doesNotMatch(php, /if \(!\$prod \|\| \$prod->get_status\(\) === 'trash'\) \{/, "the weak trash-only gate must be gone");
});

test("create and price agree about what is sellable", () => {
  // They disagreed: price demanded `publish` and refused anything the cart
  // wouldn't take, while create accepted almost anything — and only the weaker
  // one could produce a real payable order. "Check price" saying no while
  // "Create order" says yes is the shape that ends in a £0 order.
  const publishChecks = [...php.matchAll(/get_status\(\) === 'publish'|get_status\(\) !== 'publish'/g)];
  assert.ok(publishChecks.length >= 2, "both the create and price routes must gate on publish");
});

test("every option the plugin writes is removed on uninstall", () => {
  // Derived from the generated source, not hand-listed. A hand-written list is
  // exactly how the pairing secret came to survive uninstall in the first place:
  // three options passed through a cleanup path that nobody updated when a
  // fourth was added. Enumerate the class, let the test iterate it.
  const written = new Set(
    [...php.matchAll(/(?:update_option|add_option)\(\s*'(roveki_[a-z_]+)'/g)].map((m) => m[1]),
  );
  assert.ok(written.size >= 4, `expected to find the plugin's option writes, found ${written.size}`);

  const uninstall = /function roveki_uninstall\(\)\s*\{([\s\S]*?)\n\}/.exec(php);
  assert.ok(uninstall, "the plugin must define roveki_uninstall()");
  const removed = new Set(
    [...uninstall[1].matchAll(/delete_option\(\s*'(roveki_[a-z_]+)'/g)].map((m) => m[1]),
  );

  const leaked = [...written].filter((o) => !removed.has(o)).sort();
  assert.deepEqual(
    leaked,
    [],
    "these options outlive uninstall — add a delete_option() for each to roveki_uninstall()",
  );
  assert.match(php, /register_uninstall_hook\(__FILE__, 'roveki_uninstall'\)/);
});

test("the pairing secret is never autoloaded", () => {
  // Omitting the third argument makes a NEW option autoload, so this HMAC secret
  // would be read into memory on every request the store serves. It is only ever
  // needed on the push/command paths.
  assert.match(php, /update_option\('roveki_push_secret', \$data\['push_secret'\], false\)/);
  const writes = [...php.matchAll(/update_option\('roveki_[a-z_]+',[^;]*?\);/g)].map((m) => m[0]);
  const autoloaded = writes.filter((w) => !/,\s*false\s*\)\s*;$/.test(w));
  assert.deepEqual(autoloaded, [], "every option write must pass an explicit autoload=false");
});

test("uninstall and deactivation both clear the queued jobs", () => {
  // A one-shot job that fires with no handler registered makes WP-Cron retry a
  // dead hook on every request.
  for (const hook of ["roveki_sync_cron", "roveki_health_cron", "roveki_ping_job", "roveki_deliver"]) {
    const clears = [...php.matchAll(new RegExp(`wp_clear_scheduled_hook\\('${hook}'\\)`, "g"))];
    assert.ok(clears.length >= 2, `${hook} must be cleared on BOTH deactivation and uninstall`);
  }
});

test("the header pins updates away from wordpress.org", () => {
  // Without this the .org API is consulted for any plugin whose slug matches one
  // published there — which would offer someone else's code as an update to a
  // privately distributed plugin that updates itself.
  assert.match(php, /^ \* Update URI: false$/m);
  assert.match(php, /^ \* Requires PHP: 7\.4$/m);
  assert.match(php, /^ \* Requires at least: 5\.9$/m);
});

test("the PHP is assembled from every chunk, once each, in order", () => {
  // The generator is eight modules concatenated by renderPluginPhp (ADR 0025).
  // A dropped chunk would produce a plugin that still parses and still passes
  // most of the tests above — it would simply be missing a feature. So assert
  // the seams directly: one opening tag, every concern present, and no PHP
  // function defined twice (which is what a chunk pasted in twice looks like).
  const php = renderPluginPhp(CFG);
  assert.equal(php.split("<?php\n/**").length - 1, 1, "exactly one plugin header");
  for (const marker of [
    "function roveki_opt(",          // header
    "function roveki_deliver_event(", // delivery
    "function roveki_health(",        // tracking
    "function roveki_verify_signature(", // rest
    "function roveki_create_order(",  // create-order
    "register_uninstall_hook(",       // hooks
    "function roveki_price_order(",   // price-order
    "function roveki_settings_page(", // admin
  ]) {
    assert.equal(php.split(marker).length - 1, 1, `${marker} appears exactly once`);
  }
  const defined = [...php.matchAll(/^function (roveki_\w+)\(/gm)].map((m) => m[1]);
  assert.equal(new Set(defined).size, defined.length, `duplicate PHP function: ${defined.join(", ")}`);
});
