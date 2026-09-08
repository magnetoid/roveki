import { getCredentials } from "@/lib/settings";
import { fetchWithRetry } from "@/lib/http";
import type { ValidationResult } from "@/lib/connections/types";

export class WooError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "WooError";
    this.status = status;
  }
}

export interface WooPage<T> {
  data: T[];
  total: number;
  totalPages: number;
  /** False when the x-wp-totalpages header was absent (stripped by a proxy/CDN) —
   * totalPages then holds the untrustworthy fallback of 1 (audit W11). */
  hasTotalPages: boolean;
}

function authHeader(key: string, secret: string): string {
  const token = Buffer.from(`${key}:${secret}`).toString("base64");
  return `Basic ${token}`;
}

type QueryValue = string | number | boolean | undefined;

/** Retry/timeout budget. The default is tuned for BACKGROUND syncs, where waiting
 * out a struggling store beats losing the run: up to 5 attempts of 60s plus
 * backoff is ~5 minutes worst case. Anything on a user-facing request path must
 * pass its own, far smaller budget — a page render has no 5 minutes to give. */
export interface WooGetBudget {
  retries?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
}
const SYNC_BUDGET: Required<WooGetBudget> = { retries: 4, baseDelayMs: 800, timeoutMs: 60_000 };

/** GET a WooCommerce REST collection, returning data plus pagination headers. */
export async function wooGet<T>(
  resource: string,
  params: Record<string, QueryValue> = {},
  budget: WooGetBudget = {},
): Promise<WooPage<T>> {
  const creds = await getCredentials();
  if (!creds.wooStoreUrl || !creds.wooConsumerKey || !creds.wooConsumerSecret) {
    throw new WooError("WooCommerce is not configured");
  }

  const url = new URL(`${creds.wooStoreUrl}/wp-json/wc/v3/${resource}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) url.searchParams.set(k, String(v));
  }

  const res = await fetchWithRetry(
    url,
    {
      headers: {
        Authorization: authHeader(creds.wooConsumerKey, creds.wooConsumerSecret),
        Accept: "application/json",
      },
    },
    { ...SYNC_BUDGET, ...budget },
  );

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new WooError(
      `WooCommerce ${res.status} on ${resource}: ${body.slice(0, 300)}`,
      res.status,
    );
  }

  const data = (await res.json()) as T[];
  return {
    data,
    total: Number(res.headers.get("x-wp-total") ?? data.length),
    totalPages: Number(res.headers.get("x-wp-totalpages") ?? 1),
    /** False when a proxy/CDN stripped the pagination header — pagination then
     * falls back to full-page inference instead of trusting "1 page" (audit W11). */
    hasTotalPages: res.headers.get("x-wp-totalpages") != null,
  };
}

/* ---- Raw shapes (only the fields we read; full payload kept in `raw`). ---- */

export interface WooOrderRaw {
  id: number;
  number?: string;
  status?: string;
  currency?: string;
  total?: string;
  total_tax?: string;
  discount_total?: string;
  customer_id?: number;
  date_created_gmt?: string | null;
  date_paid_gmt?: string | null;
  date_completed_gmt?: string | null;
  date_modified_gmt?: string | null;
  billing?: {
    email?: string;
    first_name?: string;
    last_name?: string;
    phone?: string;
    company?: string;
    address_1?: string;
    address_2?: string;
    city?: string;
    state?: string;
    postcode?: string;
    country?: string;
  };
  line_items?: Array<{
    id: number;
    product_id?: number;
    variation_id?: number;
    name?: string;
    sku?: string;
    quantity?: number;
    subtotal?: string;
    total?: string;
  }>;
  // Order detail fields (§4/§15/§16).
  shipping_total?: string;
  payment_method?: string;
  payment_method_title?: string;
  created_via?: string;
  coupon_lines?: Array<{ code?: string }>;
  shipping_lines?: Array<{ method_title?: string }>;
  refunds?: Array<{ total?: string; date_created_gmt?: string | null }>;
  shipping?: {
    first_name?: string;
    last_name?: string;
    company?: string;
    address_1?: string;
    address_2?: string;
    city?: string;
    state?: string;
    postcode?: string;
    country?: string;
  };
}

export interface WooCustomerRaw {
  id: number;
  email?: string;
  first_name?: string;
  last_name?: string;
  username?: string;
  is_paying_customer?: boolean;
  orders_count?: number;
  total_spent?: string;
  date_created_gmt?: string | null;
  date_modified_gmt?: string | null;
}

export interface WooProductRaw {
  id: number;
  name?: string;
  slug?: string;
  sku?: string;
  type?: string;
  status?: string;
  price?: string;
  regular_price?: string;
  total_sales?: number;
  date_created_gmt?: string | null;
  date_modified_gmt?: string | null;
  categories?: Array<{ id: number; name?: string; slug?: string }>;
  brands?: Array<{ id: number; name?: string }>;
}

export interface WooCategoryRaw {
  id: number;
  name?: string;
  slug?: string;
  parent?: number;
  count?: number;
}

/** Quick authenticated check used by the Connections panel. */
export async function validateWoo(): Promise<ValidationResult> {
  const start = performance.now();
  try {
    const orders = await wooGet<WooOrderRaw>("orders", { per_page: 1 });
    const products = await wooGet<WooProductRaw>("products", { per_page: 1 });
    return {
      ok: true,
      latencyMs: Math.round(performance.now() - start),
      message: `Connected — ${orders.total.toLocaleString()} orders, ${products.total.toLocaleString()} products visible.`,
      detail: { orders: orders.total, products: products.total },
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - start),
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
