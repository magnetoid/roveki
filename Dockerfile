FROM node:22-bookworm-slim

RUN corepack enable

WORKDIR /app

COPY package.json pnpm-lock.yaml ./
# pnpm-workspace.yaml ignores sharp/unrs-resolver builds; pnpm 12 also
# blocks all other build scripts until approved. Allow the compilers
# Next needs, without that workspace deny-list.
RUN printf '%s\n' \
      'onlyBuiltDependencies[]=esbuild' \
      'onlyBuiltDependencies[]=sharp' \
      'onlyBuiltDependencies[]=unrs-resolver' \
      > .npmrc \
    && pnpm install --frozen-lockfile

COPY . .

ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production

RUN pnpm build

EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

CMD ["pnpm", "start"]
