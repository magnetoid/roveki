#!/bin/sh
# Apply migrations, then hand off to the server.
#
# Migrations run here rather than in the image build because the build has no
# database to reach. They run before the server binds its port, so Coolify's
# health check cannot mark a container healthy while its schema is half-applied.
#
# `set -e` is the point: if the migration fails the container exits non-zero and
# the orchestrator keeps the previous version serving. Starting anyway would put
# a server in front of a schema it does not match.
set -e

if [ -n "$DATABASE_URL" ]; then
  echo "[entrypoint] applying migrations…"
  node migrate.mjs
else
  # No DATABASE_URL means the app would fall back to embedded PGlite inside an
  # ephemeral container filesystem — every redeploy would silently start with an
  # empty database. Refuse rather than pretend.
  echo "[entrypoint] DATABASE_URL is not set. Refusing to start:"
  echo "[entrypoint]   without it the app falls back to an in-container database"
  echo "[entrypoint]   that is destroyed on every redeploy."
  exit 1
fi

echo "[entrypoint] starting Roveki on ${HOSTNAME:-0.0.0.0}:${PORT:-3000}"
exec "$@"
