/**
 * The WordPress admin surface: the self-update check that points the plugins
 * screen at the CRM, and the settings page.
 */

export const ADMIN_PHP = `function roveki_update_info() {
  $res = wp_remote_get(ROVEKI_APP . '/api/connectors/wordpress/update?key=' . rawurlencode(ROVEKI_KEY), array('timeout' => 6));
  if (is_wp_error($res) || (int) wp_remote_retrieve_response_code($res) !== 200) { return null; }
  $info = json_decode(wp_remote_retrieve_body($res), true);
  return (is_array($info) && !empty($info['version'])) ? $info : null;
}
add_filter('pre_set_site_transient_update_plugins', function ($transient) {
  if (empty($transient) || empty($transient->checked)) { return $transient; }
  $info = roveki_update_info();
  if ($info && version_compare($info['version'], ROVEKI_VERSION, '>')) {
    $transient->response[ROVEKI_BASENAME] = (object) array(
      'slug'        => ROVEKI_SLUG,
      'plugin'      => ROVEKI_BASENAME,
      'new_version' => $info['version'],
      'package'     => isset($info['download_url']) ? $info['download_url'] : '',
      'url'         => ROVEKI_APP,
    );
  }
  return $transient;
});
add_filter('plugins_api', function ($result, $action, $args) {
  if ($action !== 'plugin_information' || empty($args->slug) || $args->slug !== ROVEKI_SLUG) { return $result; }
  $info = roveki_update_info();
  if (!$info) { return $result; }
  return (object) array(
    'name'          => 'Roveki CRM Connector',
    'slug'          => ROVEKI_SLUG,
    'version'       => $info['version'],
    'author'        => 'Roveki CRM',
    'download_link' => isset($info['download_url']) ? $info['download_url'] : '',
    'sections'      => array('description' => 'Connects this WordPress / WooCommerce site to your Roveki CRM — data sync, on-site tracking, live chat, web push and presence.'),
  );
}, 10, 3);

/** Settings screen: toggle features and show connection status. */
add_action('admin_menu', function () {
  add_options_page('Roveki CRM', 'Roveki CRM', 'manage_options', 'roveki', 'roveki_settings_page');
});
add_action('admin_init', function () {
  register_setting('roveki', 'roveki_webhooks');
  register_setting('roveki', 'roveki_sync');
  register_setting('roveki', 'roveki_chat');
  register_setting('roveki', 'roveki_track');
  register_setting('roveki', 'roveki_push');
});
function roveki_settings_page() {
  if (!current_user_can('manage_options')) { return; }
  $masked = '••••' . substr(ROVEKI_KEY, -4);
  $woo = class_exists('WooCommerce');
  $health = roveki_health();
  ?>
  <div class="wrap">
    <h1>Roveki CRM Connector</h1>
    <p>Connected to <code><?php echo esc_html(ROVEKI_APP); ?></code> · site key <code><?php echo esc_html($masked); ?></code></p>
    <?php if ($health && !empty($health['ok'])) {
      echo '<div class="notice notice-success inline"><p>&#10003; Reached ' . esc_html(isset($health['product']) ? $health['product'] : 'the CRM') . ' <code>' . esc_html(isset($health['version']) ? $health['version'] : '') . '</code> — this site is registered as connected.</p></div>';
    } else {
      echo '<div class="notice notice-error inline"><p>&#10007; Couldn\\'t reach the CRM at <code>' . esc_html(ROVEKI_APP) . '</code>. Check the site is online and the site key matches the one in the CRM.</p></div>';
    } ?>
    <?php if (!$woo) { echo '<div class="notice notice-warning inline"><p>WooCommerce isn\\'t active — the data-sync options below have no effect until it is.</p></div>'; } ?>
    <form method="post" action="options.php">
      <?php settings_fields('roveki'); ?>

      <h2 class="title">Data sync</h2>
      <p class="description">How this store sends order &amp; product data to your CRM. The CRM <strong>reads</strong> your shop over the WooCommerce REST API. It can also create a <strong>pending</strong> order on a signed, staff-initiated request (so a customer can pay by link) — nothing else about your shop is ever changed.</p>
      <table class="form-table" role="presentation">
        <tr>
          <th scope="row">Webhooks</th>
          <td>
            <label><input type="checkbox" name="roveki_webhooks" value="1" <?php checked(roveki_webhooks_on()); ?>> Push orders &amp; registrations to the CRM instantly</label>
            <p class="description">Server-side — each order change and new customer registration is pushed the moment it happens (signed); the CRM then reads that record back over the REST API. Product changes nudge a sync.</p>
          </td>
        </tr>
        <tr>
          <th scope="row">Incremental REST sync</th>
          <td>
            <label><input type="checkbox" name="roveki_sync" value="1" <?php checked(roveki_sync_on()); ?>> Poll the CRM to pull changes every 15 minutes</label>
            <p class="description">A safety net that catches anything a missed webhook didn't — only new/changed records are pulled.</p>
          </td>
        </tr>
      </table>

      <h2 class="title">On-site scripts</h2>
      <table class="form-table" role="presentation">
        <tr>
          <th scope="row">Tracking &amp; analytics</th>
          <td>
            <label><input type="checkbox" name="roveki_track" value="1" <?php checked(roveki_track_on()); ?>> Capture on-site &amp; WooCommerce behaviour</label>
            <p class="description">A JavaScript snippet on the storefront sends page, product, cart and checkout events to the CRM.</p>
          </td>
        </tr>
        <tr>
          <th scope="row">Live chat</th>
          <td><label><input type="checkbox" name="roveki_chat" value="1" <?php checked(roveki_chat_on()); ?>> Show the chat widget on the site</label></td>
        </tr>
        <tr>
          <th scope="row">Web push</th>
          <td><label><input type="checkbox" name="roveki_push" value="1" <?php checked(roveki_push_on()); ?>> Enable browser push opt-in</label></td>
        </tr>
      </table>
      <?php submit_button(); ?>
    </form>
  </div>
  <?php
}`;
