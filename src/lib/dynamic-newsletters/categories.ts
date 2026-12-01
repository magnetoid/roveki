import { getClient } from "@/db";

/** The store's categories, for the "Fill gaps from these categories" list on
 * the plugin's config page. Read from the local mirror only. */
export async function listStoreCategories(): Promise<{ id: number; name: string }[]> {
  const { rows } = await getClient().query<{ id: number; name: string }>(
    `SELECT id, coalesce(name, '(unnamed)') AS name FROM woo_categories ORDER BY name, id`,
  );
  return rows;
}
