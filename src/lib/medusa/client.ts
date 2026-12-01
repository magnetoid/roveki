/**
 * Medusa v2 Admin API client — GET ONLY.
 *
 * Same posture as the WooCommerce client (ADR 0007, charter non-negotiable):
 * data flows IN and never back. There is no write path here, no method
 * parameter to pass one, and a guard rule refuses write-method literals
 * anywhere under `src/lib/medusa/`.
 *
 * Auth is a Medusa secret API key sent as HTTP Basic with an empty password,
 * which is what `/admin` accepts for a machine caller. Pagination is
 * limit/offset with a `count` in the body, so unlike WooCommerce there is no
 * header to be stripped by a proxy — the total is always trustworthy.
 */
import { getCredentials } from "@/lib/settings";
import { fetchWithRetry } from "@/lib/http";
import type { ValidationResult } from "@/lib/connections/types";

export class MedusaError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "MedusaError";
    this.status = status;
  }
}

export interface MedusaPage<T> {
  data: T[];
  /** Total matching the filter, from the response body. */
  count: number;
  limit: number;
  offset: number;
}

/** Retry/timeout budget, tuned like the Woo client's: background syncs would
 * rather wait out a struggling store than lose the run. Anything on a
 * user-facing request path must pass its own, far smaller budget. */
export interface MedusaGetBudget {
  retries?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
}
const SYNC_BUDGET: Required<MedusaGetBudget> = { retries: 4, baseDelayMs: 800, timeoutMs: 60_000 };

type QueryValue = string | number | boolean | undefined;

function authHeader(apiKey: string): string {
  // Medusa v2 accepts the secret API key as the Basic username with no
  // password. Sending it this way rather than as a bearer keeps it out of
  // any proxy log that records Authorization schemes but not credentials.
  return `Basic ${Buffer.from(`${apiKey}:`).toString("base64")}`;
}

/** The configured store's base URL, without a trailing slash. */
export async function medusaBaseUrl(): Promise<string | null> {
  const creds = await getCredentials();
  return creds.medusaStoreUrl ? creds.medusaStoreUrl.replace(/\/+$/, "") : null;
}

/**
 * GET one page of a Medusa Admin collection.
 *
 * `resource` is the path under `/admin` and `key` the array field in the
 * response body ("orders", "customers", "products"), which Medusa names after
 * the resource rather than returning a bare array.
 */
export async function medusaGet<T>(
  resource: string,
  key: string,
  params: Record<string, QueryValue> = {},
  budget: MedusaGetBudget = {},
): Promise<MedusaPage<T>> {
  const creds = await getCredentials();
  if (!creds.medusaStoreUrl || !creds.medusaApiKey) {
    throw new MedusaError("Medusa is not configured");
  }

  const url = new URL(`${creds.medusaStoreUrl.replace(/\/+$/, "")}/admin/${resource}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) url.searchParams.set(k, String(v));
  }

  const res = await fetchWithRetry(
    url,
    { headers: { Authorization: authHeader(creds.medusaApiKey), Accept: "application/json" } },
    { ...SYNC_BUDGET, ...budget },
  );

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new MedusaError(`Medusa ${res.status} on ${resource}: ${body.slice(0, 300)}`, res.status);
  }

  const json = (await res.json()) as Record<string, unknown>;
  const data = (json[key] ?? []) as T[];
  if (!Array.isArray(data)) {
    throw new MedusaError(`Medusa returned no "${key}" array on ${resource}`);
  }
  return {
    data,
    count: typeof json.count === "number" ? json.count : data.length,
    limit: typeof json.limit === "number" ? json.limit : data.length,
    offset: typeof json.offset === "number" ? json.offset : 0,
  };
}

/* ---- Raw shapes (only the fields read; the full payload is kept in `raw`). ---- */

/** Medusa money is an integer in the currency's smallest unit. */
export interface MedusaAddressRaw {
  first_name?: string | null;
  last_name?: string | null;
  company?: string | null;
  address_1?: string | null;
  address_2?: string | null;
  city?: string | null;
  province?: string | null;
  postal_code?: string | null;
  country_code?: string | null;
  phone?: string | null;
}

export interface MedusaOrderRaw {
  id: string;
  display_id?: number | null;
  status?: string | null;
  /** Medusa tracks these separately from `status`; the mirror folds them in. */
  payment_status?: string | null;
  fulfillment_status?: string | null;
  currency_code?: string | null;
  total?: number | null;
  subtotal?: number | null;
  tax_total?: number | null;
  discount_total?: number | null;
  shipping_total?: number | null;
  refunded_total?: number | null;
  email?: string | null;
  customer_id?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  canceled_at?: string | null;
  billing_address?: MedusaAddressRaw | null;
  shipping_address?: MedusaAddressRaw | null;
  items?: Array<{
    id: string;
    product_id?: string | null;
    variant_id?: string | null;
    title?: string | null;
    /** The product's own title, kept even when the line has no product link. */
    product_title?: string | null;
    variant_sku?: string | null;
    quantity?: number | null;
    subtotal?: number | null;
    total?: number | null;
  }> | null;
  payment_collections?: Array<{
    payments?: Array<{ provider_id?: string | null; captured_at?: string | null }> | null;
  }> | null;
  shipping_methods?: Array<{ name?: string | null }> | null;
  promotions?: Array<{ code?: string | null }> | null;
}

export interface MedusaCustomerRaw {
  id: string;
  email?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  phone?: string | null;
  has_account?: boolean | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface MedusaProductRaw {
  id: string;
  title?: string | null;
  handle?: string | null;
  status?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  variants?: Array<{
    id: string;
    sku?: string | null;
    prices?: Array<{ amount?: number | null; currency_code?: string | null }> | null;
  }> | null;
  categories?: Array<{ id: string; name?: string | null; handle?: string | null }> | null;
  /** Cover image URL; also the first of `images` in most stores. */
  thumbnail?: string | null;
  images?: Array<{ url?: string | null }> | null;
}

export interface MedusaCategoryRaw {
  id: string;
  name?: string | null;
  handle?: string | null;
  parent_category_id?: string | null;
}

/** Quick authenticated check used by the Connectors panel. */
export async function validateMedusa(): Promise<ValidationResult> {
  const start = performance.now();
  try {
    const orders = await medusaGet<MedusaOrderRaw>("orders", "orders", { limit: 1 });
    const products = await medusaGet<MedusaProductRaw>("products", "products", { limit: 1 });
    return {
      ok: true,
      latencyMs: Math.round(performance.now() - start),
      message: `Connected — ${orders.count.toLocaleString()} orders, ${products.count.toLocaleString()} products visible.`,
      detail: { orders: orders.count, products: products.count },
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - start),
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
