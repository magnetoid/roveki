/**
 * Public surface of the WordPress connector plugin generator, exactly what the
 * single-file wordpress-plugin.ts exported. The PHP itself lives in the sibling
 * modules, one per concern, concatenated here in the order it must appear.
 */
import type { WpPluginConfig } from "./config";
import { SLUG } from "./config";
import { headerPhp } from "./header";
import { DELIVERY_PHP } from "./delivery";
import { trackingPhp } from "./tracking";
import { REST_PHP } from "./rest";
import { CREATE_ORDER_PHP } from "./create-order";
import { HOOKS_PHP } from "./hooks";
import { PRICE_ORDER_PHP } from "./price-order";
import { ADMIN_PHP } from "./admin";
import { zipSingleFile } from "./zip";

export type { WpPluginConfig } from "./config";
export { WORDPRESS_PLUGIN_VERSION } from "./config";

export function renderPluginPhp(cfg: WpPluginConfig): string {
  return [
    headerPhp(cfg),
    DELIVERY_PHP,
    trackingPhp(cfg),
    REST_PHP,
    CREATE_ORDER_PHP,
    HOOKS_PHP,
    PRICE_ORDER_PHP,
    ADMIN_PHP,
  ].join("\n") + "\n";
}

export function buildWordpressPlugin(cfg: WpPluginConfig): { filename: string; body: Buffer } {
  const php = renderPluginPhp(cfg);
  const body = zipSingleFile(`${SLUG}/${SLUG}.php`, php);
  return { filename: `${SLUG}.zip`, body };
}
