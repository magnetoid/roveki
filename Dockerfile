# Roveki CRM — container image for Coolify (or any Docker host).
#
# Three stages so the final image carries only what serves requests: Next's
# standalone server, its traced node_modules, the static assets, and a small
# plain-JS migrator. Build tooling, the test suite and the full dependency tree
# stay behind in earlier stages.
#
# Node 24 on Alpine. `sharp` is in pnpm's ignoredBuiltDependencies so nothing
# here compiles native code; libc6-compat is present because Next's own
# binaries expect glibc symbols musl does not provide by default.

# Note for anyone comparing against the previous single-stage Dockerfile: it
# pinned pnpm 9 to dodge pnpm 10's build-script block, and then had to delete
# pnpm-workspace.yaml because pnpm 9 mistakes it for a workspace. Both hacks are
# gone. The block is handled properly now — the skipped packages are declared in
# pnpm-workspace.yaml's ignoredBuiltDependencies and the install passes
# --ignore-scripts — so the repo keeps one current pnpm and the file stays.
ARG NODE_VERSION=24-alpine

# ---------------------------------------------------------------- deps ---
FROM node:${NODE_VERSION} AS deps
RUN apk add --no-cache libc6-compat
WORKDIR /app
RUN corepack enable
# Lockfile first: this layer is cached until a dependency actually changes,
# so an ordinary source edit does not reinstall 900 packages.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# NODE_ENV=development on the INSTALL, deliberately and regardless of what the
# platform injects. Coolify sets NODE_ENV=production at build time; pnpm then
# skips devDependencies, and Next cannot compile without TypeScript, Tailwind
# and the ESLint config. The build itself still runs as production (below) —
# this only governs which packages land in node_modules.
#
# --ignore-scripts, deliberately. The only packages here with install scripts
# are esbuild, sharp and unrs-resolver, and all three are already declared in
# pnpm-workspace.yaml's ignoredBuiltDependencies — so this skips exactly what a
# local install skips, and produces the same node_modules. Without the flag
# pnpm 10 aborts the install outright (ERR_PNPM_IGNORED_BUILDS) rather than
# warning, which is what a non-interactive build gets.
#
# Plain RUN, no BuildKit cache mount: this has to build under the legacy builder
# too, and a Dockerfile that only works with BuildKit enabled is a trap for
# whoever next runs `docker build` without it. The COPY above already gives the
# caching that matters — this layer is reused until a dependency changes.
RUN NODE_ENV=development pnpm install --frozen-lockfile --ignore-scripts

# --------------------------------------------------------------- build ---
FROM node:${NODE_VERSION} AS builder
RUN apk add --no-cache libc6-compat
WORKDIR /app
RUN corepack enable
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Telemetry off: a build should not phone home from someone else's server.
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production
# Compiling this app needs roughly 4GB. A builder with less is killed mid-build
# with exit 137 (SIGKILL) and no error message, which reads like a hang rather
# than an out-of-memory. Raise the V8 heap so Node uses the room it is given;
# if the host genuinely has less, add swap or build the image elsewhere and
# push it, because no flag makes the compile fit in 2GB.
ENV NODE_OPTIONS=--max-old-space-size=4096

# The build prerenders /offline, which reads the settings table. With no
# DATABASE_URL the app falls back to embedded PGlite, so migrate that throwaway
# database first — otherwise the export fails on `relation "settings" does not
# exist`. This .pgdata is a build artefact and never reaches the final image;
# the running container talks to real Postgres.
# DATABASE_URL is CLEARED for the build, on purpose. Coolify injects the app's
# real connection string into the build environment too; without this the
# build-time migrate would run against production Postgres and /offline would
# prerender from it. Blanking it forces the embedded PGlite path, so the build
# is hermetic and cannot touch live data. AUTH_SECRET gets a placeholder for the
# same reason: the crypto guards fail closed when it is absent, and a prerender
# must not need the real one.
# check:bundle runs HERE, between the build and the image, because it is the
# only place it can: it inspects the finished client chunks for server-only
# code, so it needs a completed build and cannot live in `pnpm test`. Left out,
# a "use client" component that imports a module reaching @/db silently pulls
# node-postgres into the browser bundle — which is not silent at all, it fails
# the Next build on a Node built-in. Failing here names the cause instead.
RUN DATABASE_URL= AUTH_SECRET=build-placeholder pnpm db:migrate \
 && DATABASE_URL= AUTH_SECRET=build-placeholder pnpm build \
 && pnpm check:bundle \
 && mkdir -p /migrate-nm \
 && cp -RL node_modules/drizzle-orm /migrate-nm/drizzle-orm

# --------------------------------------------------------------- runner ---
FROM node:${NODE_VERSION} AS runner
RUN apk add --no-cache libc6-compat
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

# Run as a non-root user. Next's standalone server never writes to the image,
# so nothing here needs to be writable.
RUN addgroup -g 1001 -S nodejs && adduser -S -u 1001 -G nodejs roveki

# Static assets: `public/` is served as-is, `.next/static` is the hashed
# client bundle. Neither is inside the standalone output.
COPY --from=builder --chown=roveki:nodejs /app/public ./public
COPY --from=builder --chown=roveki:nodejs /app/.next/static ./.next/static

# The server itself, plus the node_modules Next traced as actually reachable.
COPY --from=builder --chown=roveki:nodejs /app/.next/standalone ./

# Migrations and the runner that applies them. `drizzle/` holds the SQL Drizzle
# replays plus the journal it checks against, so re-running an unchanged schema
# is a no-op. The migrator is a separate Node process (`node migrate.mjs`).
# Next standalone traces `pg` as an external package but *bundles* drizzle-orm
# into server chunks, so `/app/node_modules` has next/pg/react/react-dom only.
# Without copying drizzle-orm here, boot dies with ERR_MODULE_NOT_FOUND and
# nginx on :9108 stays 502.
COPY --from=builder --chown=roveki:nodejs /app/scripts/migrate-container.mjs ./migrate.mjs
COPY --from=builder --chown=roveki:nodejs /migrate-nm/drizzle-orm ./node_modules/drizzle-orm
COPY --from=builder --chown=roveki:nodejs /app/drizzle ./drizzle
COPY --from=builder --chown=roveki:nodejs /app/docker-entrypoint.sh ./docker-entrypoint.sh
RUN chmod +x ./docker-entrypoint.sh

USER roveki
EXPOSE 3000

ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["node", "server.js"]
