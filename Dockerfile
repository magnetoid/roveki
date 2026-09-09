FROM node:22-bookworm-slim

# Pin pnpm 9: pnpm 10/12 block dependency build scripts (esbuild/sharp)
# unless they are pre-approved in pnpm-workspace.yaml.
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate

WORKDIR /app

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .

ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production

RUN pnpm build

EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

CMD ["pnpm", "start"]
