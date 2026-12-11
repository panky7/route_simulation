# syntax=docker/dockerfile:1

# Production image for Déviation (Château-Landon 77570)
# Hosted on a VPS in France / EU (REQ-NFR-05).

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
ENV TZ="Europe/Paris"
RUN corepack enable && corepack prepare pnpm@12.29.0 --activate

FROM base AS deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 make g++ sqlite3 ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json tsconfig.scripts.json ./
COPY apps/web/package.json apps/web/
COPY packages/engine/package.json packages/engine/
COPY pipeline/package.json pipeline/

RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY config ./config
COPY packages/engine ./packages/engine
COPY pipeline ./pipeline
COPY apps/web ./apps/web
COPY scripts ./scripts

RUN pnpm --filter @deviation/web build

FROM base AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV DATABASE_PATH=/var/lib/deviation/db/deviation.sqlite
ENV DATA_DIR=/var/lib/deviation/data
ENV BACKUP_DIR=/var/lib/deviation/backups
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

RUN apt-get update && apt-get install -y --no-install-recommends \
    sqlite3 ca-certificates tzdata \
  && rm -rf /var/lib/apt/lists/*

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/web/node_modules ./apps/web/node_modules
COPY --from=build /app/apps/web/build ./apps/web/build
COPY --from=build /app/apps/web/drizzle ./apps/web/drizzle
COPY --from=build /app/apps/web/package.json ./apps/web/package.json
COPY --from=build /app/packages/engine ./packages/engine
COPY --from=build /app/pipeline ./pipeline
COPY --from=build /app/config ./config
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/pnpm-workspace.yaml ./pnpm-workspace.yaml

# Install Playwright Chromium for server-side PDF / PNG export rendering (T-23)
RUN pnpm exec playwright install --with-deps chromium

RUN mkdir -p /var/lib/deviation/db /var/lib/deviation/data /var/lib/deviation/backups \
  && chown -R node:node /var/lib/deviation /app

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "apps/web/build/index.js"]
