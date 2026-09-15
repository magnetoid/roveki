#!/usr/bin/env bash
# The app the browser smoke run drives — a production build against a fresh,
# throwaway PGlite database with one admin and the deterministic demo seed.
#
# Nothing here can reach a hosted database. DATABASE_URL is exported EMPTY,
# not unset: Next's env loader and Node's --env-file both leave an existing
# variable alone, so a developer's .env.local cannot re-point the run at Neon
# through the back door. (The seed script refuses a set DATABASE_URL anyway;
# this makes the refusal unreachable rather than relied upon.)
#
# Run `pnpm build` first — `next start` serves the build that exists. CI does;
# locally the last build you made is usually the one you want to smoke.
set -euo pipefail
cd "$(dirname "$0")/.."

export DATABASE_URL=""
export PGLITE_DIR="${PGLITE_DIR:-$PWD/.e2e-pgdata}"
export AUTH_SECRET="${AUTH_SECRET:-e2e-only-secret-never-production}"
export CRON_SECRET="${CRON_SECRET:-e2e-only-cron}"
export E2E_PORT="${E2E_PORT:-3311}"
export NODE_ENV=production

if [ ! -f .next/BUILD_ID ]; then
  echo "[e2e] no production build in .next — run 'pnpm build' first" >&2
  exit 1
fi

rm -rf "$PGLITE_DIR"
echo "[e2e] migrating a fresh database at $PGLITE_DIR"
pnpm --silent db:migrate
echo "[e2e] creating the smoke admin"
pnpm --silent user:create --email "${E2E_EMAIL:-e2e@roveki.test}" --password "${E2E_PASSWORD:-e2e-password-1}" --role admin --name "Smoke Test" >/dev/null
echo "[e2e] seeding demo data"
pnpm --silent seed >/dev/null
# The seed fills the WooCommerce mirror; nearly every screen reads the DERIVED
# tables, so without this the contacts list, analytics and My Day are all empty
# and the run proves nothing about a populated app.
# Non-core features ship OFF; a screen behind a disabled plugin renders
# nothing, so the smoke run would "pass" by skipping.
echo "[e2e] creating the fixtures the smoke run needs"
pnpm --silent e2e:fixtures >/dev/null
echo "[e2e] building the derived model"
pnpm --silent recompute >/dev/null
echo "[e2e] starting on :$E2E_PORT"
exec pnpm exec next start -p "$E2E_PORT"
