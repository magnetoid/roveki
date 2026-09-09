FROM node:22-bookworm-slim

# Pin pnpm 9: pnpm 10/12 block dependency build scripts (esbuild/sharp)
# unless they are pre-approved in pnpm-workspace.yaml.
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate

WORKDIR /app

COPY package.json pnpm-lock.yaml ./
# Coolify injects NODE_ENV=production at build time, which would skip
# Tailwind/ESLint devDependencies Next needs to compile.
RUN NODE_ENV=development pnpm install --frozen-lockfile

COPY . .
# This file is pnpm 10+ build-script policy, not a workspace. pnpm 9
# treats it as a workspace and fails with "packages field missing".
RUN rm -f pnpm-workspace.yaml

ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production

# Build-time DB must be PGlite. Coolify may inject DATABASE_URL pointing at
# an empty Postgres; /offline prerender then dies on missing `settings`.
RUN DATABASE_URL= AUTH_SECRET=build-placeholder \
    pnpm exec tsx src/db/migrate.ts \
 && DATABASE_URL= AUTH_SECRET=build-placeholder \
    pnpm build

EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

CMD ["pnpm", "start"]
