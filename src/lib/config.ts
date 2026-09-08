/**
 * Static infrastructure config from environment variables (non-secret).
 * Credentials (WooCommerce keys, Omnisend API keys) are DB-backed and editable
 * from the Settings UI — see lib/settings.ts.
 */
function clean(v: string | undefined): string | undefined {
  const t = v?.trim();
  return t && t.length ? t : undefined;
}

export const config = {
  omnisend: {
    apiBase: clean(process.env.OMNISEND_API_BASE) ?? "https://api.omnisend.com/v3",
  },
  db: {
    /** PGlite data directory (file-persisted Postgres). */
    dir: clean(process.env.PGLITE_DIR) ?? "./.pgdata",
  },
} as const;
